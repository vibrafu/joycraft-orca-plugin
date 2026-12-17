import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, assert, describe, test } from 'orca/testing'
import {
  computeFeatureStatus,
  emptyDecisionCounts,
  emptySpecCounts,
  enrichWorkspaceWithCli,
  isLocalWorkspace,
  isSemverNewer,
  parseBriefDecisions,
  parseContextMap,
  parseJoycraftYaml,
  parseSpecFrontmatterStatus,
  parseSpecQueue,
  readUpdateInfo,
  runCleanupCheck,
  runNodeScript,
  scanWorkspaceFast
} from './joycraft.ts'

const tempDirs: string[] = []

function makeTempDir(prefix = 'joycraft-orca-test-'): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('joycraft parsers and precedence', () => {
  test('isLocalWorkspace accepts local/null and rejects ssh, runtime, and WSL UNC', () => {
    assert.equal(isLocalWorkspace('local', '/Users/dev/repo'), true)
    assert.equal(isLocalWorkspace(null, '/Users/dev/repo'), true)
    assert.equal(isLocalWorkspace('ssh:example-host', '/srv/repo'), false)
    assert.equal(isLocalWorkspace('runtime:docker', '/app'), false)
    assert.equal(isLocalWorkspace('local', '\\\\wsl.localhost\\Ubuntu\\home\\dev'), false)
    assert.equal(isLocalWorkspace('local', null), false)
  })

  test('parseJoycraftYaml parses custom paths and rejects invalid config', () => {
    const valid = parseJoycraftYaml(`
# custom paths
paths:
  features: work/features
  archive: work/archive
  context: work/context
cleanup:
  impact: []
  entryWords: 2000
`)
    assert.equal(valid.ok, true)
    if (valid.ok) {
      assert.deepEqual(valid.paths, {
        features: 'work/features',
        archive: 'work/archive',
        context: 'work/context'
      })
    }

    const unknownKey = parseJoycraftYaml('pathz:\n  features: docs/features\n')
    assert.equal(unknownKey.ok, false)

    const traversal = parseJoycraftYaml('paths:\n  features: ../outside\n')
    assert.equal(traversal.ok, false)

    const tabs = parseJoycraftYaml('paths:\n\tfeatures: docs/features\n')
    assert.equal(tabs.ok, false)

    const withReviewAndQuotes = parseJoycraftYaml(`
paths:
  features: "work/features" # inline comment
  archive: 'work/archive'
review:
  model: auto
  escalateTo: inherit
  highRiskPaths: ["src/auth/**"]
`)
    assert.equal(withReviewAndQuotes.ok, true)
    if (withReviewAndQuotes.ok) {
      assert.equal(withReviewAndQuotes.paths.features, 'work/features')
      assert.equal(withReviewAndQuotes.paths.archive, 'work/archive')
    }
  })

  test('isSemverNewer compares stable semver triples and ignores invalid/null versions', () => {
    assert.equal(isSemverNewer('1.14.4', '1.14.3'), true)
    assert.equal(isSemverNewer('1.15.0', '1.14.9'), true)
    assert.equal(isSemverNewer('2.0.0', '1.99.99'), true)
    assert.equal(isSemverNewer('1.14.3', '1.14.3'), false)
    assert.equal(isSemverNewer('1.14.2', '1.14.3'), false)
    assert.equal(isSemverNewer('1.14.4-rc.1', '1.14.3'), false)
    assert.equal(isSemverNewer(null, '1.14.3'), false)
    assert.equal(isSemverNewer('1.14.4', null), false)
  })

  test('parseBriefDecisions counts all statuses and flags malformed frontmatter', () => {
    const good = `---
feature: demo
decisions: [
  { "id": "d1", "status": "open" },
  { "id": "d2", "status": "clarified" },
  { "id": "d3", "status": "backlogged" },
  { "id": "d4", "status": "assigned" },
  { "id": "d5", "status": "discarded" }
]
---
# Body
`
    const parsed = parseBriefDecisions(good, 'docs/features/demo/brief.md')
    assert.equal(parsed.ok, true)
    if (parsed.ok) {
      assert.deepEqual(parsed.counts, {
        open: 1,
        clarified: 1,
        backlogged: 1,
        assigned: 1,
        discarded: 1,
        total: 5
      })
    }

    const noFm = parseBriefDecisions('# Small job brief without frontmatter\n', 'brief.md')
    assert.equal(noFm.ok, true)
    if (noFm.ok) assert.equal(noFm.counts.total, 0)

    const badJson = parseBriefDecisions('---\ndecisions: [{ "id": "d1", ]\n---\n', 'brief.md')
    assert.equal(badJson.ok, false)

    const unclosed = parseBriefDecisions('---\ndecisions: []\n', 'brief.md')
    assert.equal(unclosed.ok, false)

    const dupId = parseBriefDecisions(
      '---\ndecisions: [{"id":"a","status":"open"},{"id":"a","status":"clarified"}]\n---\n',
      'brief.md'
    )
    assert.equal(dupId.ok, false)
  })

  test('parseSpecQueue and parseSpecFrontmatterStatus validate contracts', () => {
    const q = parseSpecQueue(
      JSON.stringify({
        schemaVersion: 1,
        feature: 'demo',
        specs: [{ id: 1, file: '01-init.md', status: 'in-review', depends_on: [] }]
      }),
      'queue.json'
    )
    assert.equal(q.ok, true)

    const badQ = parseSpecQueue('{"schemaVersion": 2}', 'queue.json')
    assert.equal(badQ.ok, false)

    const fm = parseSpecFrontmatterStatus('---\nid: 1\nstatus: done\n---\n# Spec\n')
    assert.equal(fm.error, null)
    assert.equal(fm.status, 'done')

    const badFm = parseSpecFrontmatterStatus('---\nid: 1\nstatus: invalid\n---\n')
    assert.ok(badFm.error)
  })

  test('computeFeatureStatus enforces strict precedence when inputs disagree', () => {
    const baseDecisions = { ...emptyDecisionCounts(), open: 2, total: 2 }
    const allDoneSpecs = { done: 2, inReview: 0, todo: 0, total: 2 }

    // Error > Drift > Blocked
    const errWins = computeFeatureStatus({
      errors: ['Malformed brief'],
      driftCount: 1,
      decisions: baseDecisions,
      specCounts: allDoneSpecs,
      hasQueue: true
    })
    assert.equal(errWins.statusKind, 'error')
    assert.equal(errWins.statusLabel, 'Error')

    // Drift > Blocked > Ready
    const driftWins = computeFeatureStatus({
      errors: [],
      driftCount: 1,
      decisions: baseDecisions,
      specCounts: allDoneSpecs,
      hasQueue: true
    })
    assert.equal(driftWins.statusKind, 'drift')
    assert.equal(driftWins.statusLabel, 'Drift (1 spec)')

    // Blocked > Ready to archive
    const blockedWins = computeFeatureStatus({
      errors: [],
      driftCount: 0,
      decisions: baseDecisions,
      specCounts: allDoneSpecs,
      hasQueue: true
    })
    assert.equal(blockedWins.statusKind, 'blocked')
    assert.equal(blockedWins.statusLabel, 'Blocked (2 open)')
    assert.equal(blockedWins.readyToArchive, false)

    // In review > In progress
    const reviewWins = computeFeatureStatus({
      errors: [],
      driftCount: 0,
      decisions: emptyDecisionCounts(),
      specCounts: { done: 1, inReview: 1, todo: 1, total: 3 },
      hasQueue: true
    })
    assert.equal(reviewWins.statusKind, 'in-review')
    assert.equal(reviewWins.statusLabel, 'In review (1)')

    // In progress
    const progressWins = computeFeatureStatus({
      errors: [],
      driftCount: 0,
      decisions: emptyDecisionCounts(),
      specCounts: { done: 1, inReview: 0, todo: 2, total: 3 },
      hasQueue: true
    })
    assert.equal(progressWins.statusKind, 'in-progress')
    assert.equal(progressWins.statusLabel, 'In progress (1/3)')

    // Ready to archive
    const readyWins = computeFeatureStatus({
      errors: [],
      driftCount: 0,
      decisions: emptyDecisionCounts(),
      specCounts: allDoneSpecs,
      hasQueue: true
    })
    assert.equal(readyWins.statusKind, 'ready-to-archive')
    assert.equal(readyWins.readyToArchive, true)

    // Brief only
    const briefOnly = computeFeatureStatus({
      errors: [],
      driftCount: 0,
      decisions: emptyDecisionCounts(),
      specCounts: emptySpecCounts(),
      hasQueue: false
    })
    assert.equal(briefOnly.statusKind, 'brief-only')
    assert.equal(briefOnly.statusLabel, 'Brief only')
  })

  test('parseContextMap ignores fenced blocks and flags missing targets', () => {
    const root = makeTempDir()
    mkdirSync(path.join(root, 'docs/context'), { recursive: true })
    writeFileSync(path.join(root, 'docs/context/project.md'), '# Project\n')

    const agents = `# AGENTS
\`\`\`markdown
## Context Map
| Read when | Document |
|---|---|
| Fake inside fence | [fake.md](docs/fake.md) |
\`\`\`

## Context Map

| Read when | Document |
|---|---|
| Checking project scope | [docs/context/project.md](docs/context/project.md) |
| Broken target | [docs/context/missing.md](docs/context/missing.md) |
`
    const parsed = parseContextMap(agents, root)
    assert.equal(parsed.hasContextMapHeading, true)
    assert.equal(parsed.rows.length, 2)
    assert.equal(parsed.rows[0].path, 'docs/context/project.md')
    assert.equal(parsed.rows[0].exists, true)
    assert.equal(parsed.rows[1].path, 'docs/context/missing.md')
    assert.equal(parsed.rows[1].exists, false)
  })
})

describe('workspace scan and CLI enrichment', () => {
  test('scanWorkspaceFast handles non-Joycraft, config-error, custom paths, drift, archive, and read-only cache', async () => {
    const emptyRoot = makeTempDir()
    const nonJc = await scanWorkspaceFast({
      workspaceId: 'ws-1',
      workspaceName: 'plain',
      workspacePath: emptyRoot,
      hostId: 'local',
      branch: 'main'
    })
    assert.equal(nonJc.statusKind, 'not-joycraft')

    const root = makeTempDir()
    mkdirSync(path.join(root, '.joycraft/local'), { recursive: true })
    writeFileSync(
      path.join(root, '.joycraft/installation.json'),
      JSON.stringify({ schemaVersion: 1, joycraft: '1.14.0', hosts: ['claude', 'antigravity'] })
    )
    writeFileSync(
      path.join(root, '.joycraft/local/update-check.json'),
      JSON.stringify({ version: '1.14.3', summary: 'Fixes', fetchedAt: 1700000000000 })
    )
    writeFileSync(
      path.join(root, 'joycraft.yaml'),
      'paths:\n  features: custom/features\n  archive: custom/archive\n  context: custom/context\n'
    )
    mkdirSync(path.join(root, 'custom/features/alpha/specs'), { recursive: true })
    writeFileSync(
      path.join(root, 'custom/features/alpha/brief.md'),
      '---\nfeature: alpha\ndecisions: [{"id":"d1","status":"clarified"}]\n---\n# Alpha\n'
    )
    writeFileSync(
      path.join(root, 'custom/features/alpha/specs/.joycraft-spec-queue.json'),
      JSON.stringify({
        schemaVersion: 1,
        feature: 'alpha',
        specs: [{ id: 1, file: '01-a.md', status: 'done', depends_on: [] }]
      })
    )
    writeFileSync(
      path.join(root, 'custom/features/alpha/specs/01-a.md'),
      '---\nid: 1\nstatus: todo\n---\n# Spec 1\n'
    )
    mkdirSync(path.join(root, 'custom/archive/old-feat'), { recursive: true })
    writeFileSync(path.join(root, 'custom/archive/old-feat/brief.md'), '# Archived\n')

    const snap = await scanWorkspaceFast({
      workspaceId: 'ws-2',
      workspaceName: 'demo',
      workspacePath: root,
      hostId: 'local',
      branch: 'main'
    })

    assert.equal(snap.statusKind, 'active')
    assert.equal(snap.paths.features, 'custom/features')
    assert.equal(snap.features.length, 1)
    assert.equal(snap.features[0].statusKind, 'drift')
    assert.equal(snap.features[0].driftCount, 1)
    assert.equal(snap.archived.length, 1)
    assert.equal(snap.archived[0].slug, 'old-feat')
    assert.equal(snap.health.update.installedVersion, '1.14.0')
    assert.equal(snap.health.update.cachedLatestVersion, '1.14.3')
    assert.equal(snap.health.update.updateAvailable, true)
    // Must never write .joycraft/local/preferences.json on passive scan
    assert.equal(
      requireExists(path.join(root, '.joycraft/local/preferences.json')),
      false
    )
  })

  test('enrichWorkspaceWithCli and runCleanupCheck parse exit 2 JSON stdout cleanly', async () => {
    const root = makeTempDir()
    mkdirSync(path.join(root, '.joycraft/runtime'), { recursive: true })
    mkdirSync(path.join(root, 'docs/features/feat-a/specs'), { recursive: true })
    writeFileSync(
      path.join(root, 'docs/features/feat-a/brief.md'),
      '---\nfeature: feat-a\ndecisions: []\n---\n# A\n'
    )
    writeFileSync(
      path.join(root, 'docs/features/feat-a/specs/.joycraft-spec-queue.json'),
      JSON.stringify({
        schemaVersion: 1,
        feature: 'feat-a',
        specs: [{ id: 1, file: '01.md', status: 'done', depends_on: [] }]
      })
    )
    writeFileSync(
      path.join(root, 'docs/features/feat-a/specs/01.md'),
      '---\nid: 1\nstatus: done\n---\n# 1\n'
    )
    // Stub Joycraft runtime scripts returning exit 2 with valid JSON stdout
    writeFileSync(
      path.join(root, '.joycraft/runtime/config.mjs'),
      `console.log(JSON.stringify({ source: 'defaults', paths: { features: 'docs/features', archive: 'docs/archive', context: 'docs/context' } }))\n`
    )
    writeFileSync(
      path.join(root, '.joycraft/runtime/status.mjs'),
      `console.log(JSON.stringify({
        features: [{ feature: 'feat-a', queuePath: 'docs/features/feat-a/specs/.joycraft-spec-queue.json', pendingJournal: false }],
        drift: [{ feature: 'feat-a', specId: 1, file: 'docs/features/feat-a/specs/01.md', queue: 'done', frontmatter: 'in-review', reason: 'Status CLI drift' }],
        problems: [],
        questions: [{ feature: 'feat-a', specId: 1, class: 'follow-up', id: 'f1', summary: 'Verify edge case' }],
        worktrees: { owned: 1, prunable: 0, unknown: 0 }
      }))\nprocess.exit(2)\n`
    )
    writeFileSync(
      path.join(root, '.joycraft/runtime/wiring.mjs'),
      `console.log(JSON.stringify({ wired: false, findings: [{ check: 'missing-block', path: 'AGENTS.md', line: 1, detail: 'Missing managed block' }], advice: [] }))\nprocess.exit(2)\n`
    )
    writeFileSync(
      path.join(root, '.joycraft/runtime/cleanup.mjs'),
      `console.log(JSON.stringify({ counts: { 'missing-path': 1 }, findings: [{ check: 'missing-path', path: 'docs/context/a.md', line: 5, detail: 'Dead link' }], skipped: [] }))\nprocess.exit(2)\n`
    )

    const fast = await scanWorkspaceFast({
      workspaceId: 'ws-cli',
      workspaceName: 'cli-test',
      workspacePath: root,
      hostId: 'local',
      branch: 'main'
    })
    assert.equal(fast.features[0].statusKind, 'ready-to-archive')

    const enriched = await enrichWorkspaceWithCli(fast)
    assert.equal(enriched.enriched, true)
    assert.equal(enriched.features[0].statusKind, 'drift')
    assert.equal(enriched.features[0].questions.length, 1)
    assert.equal(enriched.health.wiringStatus, 'unwired')
    assert.equal(enriched.health.wiringFindings.length, 1)
    assert.deepEqual(enriched.health.worktrees, { owned: 1, prunable: 0, unknown: 0 })

    const cleanup = await runCleanupCheck(root)
    assert.equal(cleanup.status, 'findings')
    assert.equal(cleanup.exitCode, 2)
    assert.equal(cleanup.findings.length, 1)
    assert.equal(cleanup.findings[0].path, 'docs/context/a.md')
  })

  test('readUpdateInfo handles corrupt JSON and runNodeScript handles missing, aborted, and failing scripts', async () => {
    const root = makeTempDir()
    mkdirSync(path.join(root, '.joycraft/local'), { recursive: true })
    writeFileSync(path.join(root, '.joycraft/installation.json'), '{not-json')
    writeFileSync(path.join(root, '.joycraft/local/update-check.json'), '{also-bad')

    const info = await readUpdateInfo(root)
    assert.equal(info.installedVersion, null)
    assert.equal(info.cachedLatestVersion, null)
    assert.equal(info.updateAvailable, false)
    assert.deepEqual(info.hosts, [])

    const missing = await runNodeScript(root, '.joycraft/runtime/nope.mjs', [])
    assert.match(missing.spawnError ?? '', /not found/i)

    mkdirSync(path.join(root, '.joycraft/runtime'), { recursive: true })
    writeFileSync(path.join(root, '.joycraft/runtime/fail.mjs'), 'process.stderr.write("boom\\n"); process.exit(1)\n')
    const failed = await runNodeScript(root, '.joycraft/runtime/fail.mjs', [])
    assert.equal(failed.exitCode, 1)
    assert.match(failed.stderr, /boom/)

    writeFileSync(path.join(root, '.joycraft/runtime/slow.mjs'), 'setTimeout(() => {}, 5000)\n')
    const ac = new AbortController()
    const running = runNodeScript(root, '.joycraft/runtime/slow.mjs', [], { signal: ac.signal })
    ac.abort()
    const aborted = await running
    assert.equal(aborted.exitCode, null)
    assert.ok(aborted.spawnError)
  })
})

function requireExists(p: string): boolean {
  try {
    rmSync(p, { force: false })
    return true
  } catch {
    return false
  }
}
