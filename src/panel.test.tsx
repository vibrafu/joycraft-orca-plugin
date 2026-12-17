import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as panelModule from './panel.tsx'
import type { ActiveArtifactServer, CleanupResult, WorkspaceSnapshot } from './protocol.ts'

let panel: TestPanel | undefined

afterEach(() => {
  panel?.unmount()
  panel = undefined
})

function sampleActiveSnapshot(): WorkspaceSnapshot {
  return {
    workspaceId: 'ws-1',
    workspaceName: 'orca-plugins',
    workspacePath: '/repo',
    hostId: 'local',
    branch: 'main',
    statusKind: 'active',
    statusLabel: 'Active Joycraft workspace',
    statusDetail: '1 active feature in docs/features.',
    configError: null,
    configPath: 'joycraft.yaml',
    paths: {
      features: 'docs/features',
      archive: 'docs/archive',
      context: 'docs/context'
    },
    features: [
      {
        slug: 'joycraft-orca',
        folder: 'docs/features/joycraft-orca',
        briefPath: 'docs/features/joycraft-orca/brief.md',
        queuePath: 'docs/features/joycraft-orca/specs/.joycraft-spec-queue.json',
        statusKind: 'blocked',
        statusLabel: 'Blocked (1 open)',
        statusTone: 'warning',
        statusReason: '1 open decision blocking work.',
        decisions: { open: 1, clarified: 3, backlogged: 0, assigned: 0, discarded: 0, total: 4 },
        specs: [
          {
            id: 1,
            file: '01-worker.md',
            path: 'docs/features/joycraft-orca/specs/01-worker.md',
            status: 'todo',
            frontmatterStatus: 'todo',
            drifted: false,
            driftReason: null,
            dependsOn: [],
            exists: true,
            error: null
          }
        ],
        specCounts: { done: 0, inReview: 0, todo: 1, total: 1 },
        driftCount: 0,
        errors: [],
        questions: [],
        nextCommand: null,
        readyToArchive: false,
        lastModifiedAt: 1765868400000
      }
    ],
    archived: [
      {
        slug: '2026-12-01-setup',
        folder: 'docs/archive/2026-12-01-setup',
        briefPath: 'docs/archive/2026-12-01-setup/brief.md',
        specPaths: [],
        lastModifiedAt: 1765782000000
      }
    ],
    context: {
      agentsPath: 'AGENTS.md',
      agentsExists: true,
      joycraftYamlPath: 'joycraft.yaml',
      joycraftYamlExists: true,
      contextDir: 'docs/context',
      hasContextMapHeading: true,
      rows: [
        { readWhen: 'Scope', path: 'docs/context/project.md', exists: true },
        { readWhen: 'Broken', path: 'docs/context/missing.md', exists: false }
      ],
      missingCount: 1
    },
    health: {
      wiringStatus: 'wired',
      wiringFindings: [],
      wiringAdvice: [],
      wiringError: null,
      update: {
        installedVersion: '1.14.3',
        cachedLatestVersion: '1.14.3',
        updateAvailable: false,
        cachedSummary: null,
        cachedFetchedAt: 1765860000000,
        hosts: ['claude', 'antigravity']
      },
      runtimeAvailable: true,
      worktrees: { owned: 0, prunable: 0, unknown: 0 }
    },
    activeServers: [],
    enriched: true,
    enrichmentError: null,
    scannedAt: 1765868400000
  }
}

test('renders Features, Context, and Health tabs and handles file open, artifact launch, and cleanup', async () => {
  const openedFiles: string[] = []
  let activeServers: ActiveArtifactServer[] = []
  const cleanupResult: CleanupResult = {
    status: 'findings',
    exitCode: 2,
    counts: { 'missing-path': 1 },
    findings: [
      {
        check: 'missing-path',
        path: 'docs/context/missing.md',
        line: 12,
        detail: 'Missing referenced path',
        fix: 'Update link'
      }
    ],
    skipped: [],
    error: null,
    ranAt: 1765868400000
  }

  const host = mockHost({
    capabilities: ['workspace:read', 'workspace:write'],
    results: {
      'shell.openExternal': { opened: true }
    },
    requests: {
      'joycraft.snapshot': () => ({ ...sampleActiveSnapshot(), activeServers }),
      'joycraft.openFile': (input: unknown) => {
        openedFiles.push((input as { path: string }).path)
        return { opened: true }
      },
      'joycraft.artifact.start': () => {
        const server: ActiveArtifactServer = {
          targetKey: '/repo::brief::docs/features/joycraft-orca/brief.md',
          mode: 'brief',
          targetPath: 'docs/features/joycraft-orca/brief.md',
          label: 'joycraft-orca',
          url: 'http://127.0.0.1:45678',
          pid: 12345,
          startedAt: 1765868400000
        }
        activeServers = [server]
        return { server, activeServers }
      },
      'joycraft.artifact.stop': () => {
        activeServers = []
        return { stopped: true, activeServers }
      },
      'joycraft.runCleanup': () => cleanupResult,
      'joycraft.watch.stop': () => ({ ok: true })
    }
  })

  panel = await mount(panelModule, { host, persisted: { plugin: { activeTab: 'features' } } })

  // Features tab renders primary status and opens brief.md
  assert.ok(panel.find({ type: 'Badge', text: 'Blocked (1 open)' }))
  await panel.press({ role: 'button', text: 'Open brief.md' })
  assert.deepEqual(openedFiles, ['docs/features/joycraft-orca/brief.md'])

  // Launching decision page starts worker server and opens external URL on user gesture
  await panel.press({ role: 'button', text: 'Open decisions' })
  assert.equal(host.callsOf('shell.openExternal').length, 1)
  assert.ok(panel.find({ type: 'Code', text: 'http://127.0.0.1:45678' }))

  // Stopping server clears running banner
  await panel.press({ role: 'button', text: 'Stop server' })
  assert.equal(panel.find({ type: 'Code', text: 'http://127.0.0.1:45678' }), null)

  // Context tab shows broken link warning and opens valid rows
  await panel.select({ type: 'Tabs' }, 'context')
  assert.ok(panel.find({ type: 'Callout', text: /broken Context Map/i }))
  await panel.press({ type: 'ListItem', text: /docs\/context\/project\.md/ })
  assert.ok(openedFiles.includes('docs/context/project.md'))

  // Health tab runs cleanup on demand
  await panel.select({ type: 'Tabs' }, 'health')
  assert.ok(panel.find({ type: 'Badge', text: 'Wired' }))
  await panel.press({ role: 'button', text: 'Run doc cleanup check' })
  assert.ok(panel.find({ type: 'Badge', text: '1 finding' }))

  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
  assert.deepEqual(panel.refusals, [])
})

test('renders Config error callout with Open joycraft.yaml action', async () => {
  const opened: string[] = []
  const host = mockHost({
    capabilities: ['workspace:read', 'workspace:write'],
    requests: {
      'joycraft.snapshot': {
        ...sampleActiveSnapshot(),
        statusKind: 'config-error',
        statusLabel: 'Config error',
        statusDetail: 'joycraft.yaml line 2: unknown setting "bad"',
        configError: 'joycraft.yaml line 2: unknown setting "bad"',
        configPath: 'joycraft.yaml',
        features: []
      },
      'joycraft.openFile': (input: unknown) => {
        opened.push((input as { path: string }).path)
        return { opened: true }
      },
      'joycraft.watch.stop': { ok: true }
    }
  })

  panel = await mount(panelModule, { host })
  assert.ok(panel.find({ type: 'Callout', text: /Config error/ }))
  await panel.press({ role: 'button', text: 'Open joycraft.yaml' })
  assert.deepEqual(opened, ['joycraft.yaml'])
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
  assert.deepEqual(panel.refusals, [])
})

test('shows fallback notice when shell.openExternal is cancelled and clears Starting state on artifact failure', async () => {
  let shouldFailStart = true
  const host = mockHost({
    capabilities: ['workspace:read', 'workspace:write'],
    results: {
      'shell.openExternal': { opened: false, reason: 'cancelled' }
    },
    requests: {
      'joycraft.snapshot': () => sampleActiveSnapshot(),
      'joycraft.artifact.start': () => {
        if (shouldFailStart) {
          shouldFailStart = false
          throw new Error('cli.mjs crashed')
        }
        const server: ActiveArtifactServer = {
          targetKey: '/repo::brief::docs/features/joycraft-orca/brief.md',
          mode: 'brief',
          targetPath: 'docs/features/joycraft-orca/brief.md',
          label: 'joycraft-orca',
          url: 'http://127.0.0.1:45679',
          pid: 999,
          startedAt: 1765868400000
        }
        return { server, activeServers: [server] }
      },
      'joycraft.watch.stop': { ok: true }
    }
  })

  panel = await mount(panelModule, { host, persisted: { plugin: { activeTab: 'features' } } })

  // Failure clears Starting... and renders error notice
  await panel.press({ role: 'button', text: 'Open decisions' })
  assert.ok(panel.find({ type: 'Callout', text: /cli\.mjs crashed/ }))
  assert.ok(panel.find({ role: 'button', text: 'Open decisions' }))

  // Retry succeeds; declined openExternal still renders copyable URL and browser notice
  await panel.press({ role: 'button', text: 'Open decisions' })
  assert.ok(panel.find({ type: 'Code', text: 'http://127.0.0.1:45679' }))
  assert.ok(panel.find({ type: 'Callout', text: /cancelled/i }))
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
  assert.deepEqual(panel.refusals, [])
})

test('handles enrichment error gracefully and ignores stale loadWorkspace after joycraft.updated', async () => {
  let resolveEnrich!: (snap: WorkspaceSnapshot) => void
  let snapshotCalls = 0

  const initialSnap: WorkspaceSnapshot = {
    ...sampleActiveSnapshot(),
    workspaceId: 'ws-old',
    workspaceName: 'old-repo',
    enriched: true
  }
  const secondFast: WorkspaceSnapshot = {
    ...sampleActiveSnapshot(),
    workspaceId: 'ws-old',
    workspaceName: 'old-repo',
    enriched: false
  }
  const secondWorkspace: WorkspaceSnapshot = {
    ...sampleActiveSnapshot(),
    workspaceId: 'ws-new',
    workspaceName: 'new-repo',
    enriched: true
  }

  const host = mockHost({
    capabilities: ['workspace:read', 'workspace:write'],
    requests: {
      'joycraft.snapshot': () => {
        snapshotCalls += 1
        return snapshotCalls === 1 ? initialSnap : secondFast
      },
      'joycraft.enrich': () =>
        new Promise<WorkspaceSnapshot>((resolve) => {
          resolveEnrich = resolve
        }),
      'joycraft.watch.stop': { ok: true }
    }
  })

  panel = await mount(panelModule, { host, persisted: { plugin: { activeTab: 'features' } } })
  assert.ok(panel.find({ type: 'Text', text: /old-repo/ }))

  // Trigger a refresh whose joycraft.enrich stays pending while a workspace switch arrives
  const refreshPress = panel.press({ type: 'IconButton' })
  // Wait for joycraft.snapshot to finish and joycraft.enrich to be called
  while (!resolveEnrich) {
    await new Promise((r) => setTimeout(r, 5))
  }
  const postPromise = panel.post('joycraft.updated', secondWorkspace)

  // Resolving stale enrichment from ws-old must not overwrite ws-new
  resolveEnrich({ ...secondFast, enriched: true })
  await Promise.all([postPromise, refreshPress])
  assert.ok(panel.find({ type: 'Text', text: /new-repo/ }))
  assert.equal(panel.find({ type: 'Text', text: /old-repo/ }), null)
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
  assert.deepEqual(panel.refusals, [])
})

test('renders enrichment failure banner without losing fast snapshot and renders not-joycraft / remote states', async () => {
  const host = mockHost({
    capabilities: ['workspace:read', 'workspace:write'],
    requests: {
      'joycraft.snapshot': () => ({
        ...sampleActiveSnapshot(),
        enriched: false
      }),
      'joycraft.enrich': () => {
        throw new Error('status.mjs timed out')
      },
      'joycraft.watch.stop': { ok: true }
    }
  })

  panel = await mount(panelModule, { host, persisted: { plugin: { activeTab: 'features' } } })
  assert.ok(panel.find({ type: 'Badge', text: 'Blocked (1 open)' }))
  assert.ok(panel.find({ type: 'Callout', text: /status\.mjs timed out/ }))

  await panel.post('joycraft.updated', {
    ...sampleActiveSnapshot(),
    statusKind: 'not-joycraft',
    statusLabel: 'Not a Joycraft project',
    statusDetail: 'No .joycraft/ folder found in this project.',
    features: [],
    archived: []
  })
  assert.ok(panel.find({ type: 'Badge', text: 'Not a Joycraft project' }))

  await panel.post('joycraft.updated', {
    ...sampleActiveSnapshot(),
    workspaceId: 'ws-remote',
    workspaceName: 'prod-ssh',
    hostId: 'ssh:prod',
    statusKind: 'remote-unsupported',
    statusLabel: 'Remote workspace',
    statusDetail: 'Joycraft inspection requires a local workspace.',
    features: [],
    archived: []
  })
  assert.ok(panel.find({ type: 'Badge', text: 'Remote workspace' }))
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
  assert.deepEqual(panel.refusals, [])
})

test('panel retries once on transient worker activation error and refreshes only when workspaceId changes', async () => {
  let snapshotCalls = 0
  const host = mockHost({
    capabilities: ['workspace:read', 'workspace:write'],
    requests: {
      'joycraft.snapshot': (input: unknown) => {
        snapshotCalls += 1
        if (snapshotCalls === 1) {
          throw new Error('host did not answer')
        }
        const wsId = (input as { workspaceId?: string } | undefined)?.workspaceId ?? 'ws-1'
        return {
          ...sampleActiveSnapshot(),
          workspaceId: wsId,
          workspaceName: wsId === 'ws-2' ? 'second-repo' : 'first-repo'
        }
      },
      'joycraft.watch.stop': { ok: true }
    }
  })

  panel = await mount(panelModule, { host, persisted: { plugin: { activeTab: 'features' } } })
  // Wait for the 300ms retry backoff to fire and settle
  await new Promise((resolve) => setTimeout(resolve, 350))
  await panel.settled()
  // First attempt failed with transient error; automatic retry succeeded
  assert.equal(snapshotCalls, 2)
  assert.ok(panel.find({ type: 'Text', text: /first-repo/ }))
  assert.equal(panel.find({ type: 'Callout', text: /Joycraft error/ }), null)

  // Initial workspace.changed for same workspaceId and terminal-only updates do not re-fetch
  await panel.emit('workspace.changed', {
    context: { workspaceId: 'ws-1', branch: 'main', displayName: 'first-repo', terminals: [] }
  })
  await panel.emit('workspace.changed', {
    context: {
      workspaceId: 'ws-1',
      branch: 'main',
      displayName: 'first-repo',
      terminals: [{ id: 't1', title: 'bash' }]
    }
  })
  assert.equal(snapshotCalls, 2)

  // Actual workspace switch triggers a fresh snapshot
  await panel.emit('workspace.changed', {
    context: { workspaceId: 'ws-2', branch: 'main', displayName: 'second-repo', terminals: [] }
  })
  assert.equal(snapshotCalls, 3)
  assert.ok(panel.find({ type: 'Text', text: /second-repo/ }))
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
  assert.deepEqual(panel.refusals, [])
})
