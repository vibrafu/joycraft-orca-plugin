import { defineCheck } from 'orca/testing'
import type { WorkspaceSnapshot } from './protocol.ts'

const NOW = 1765868400000

const activeSnapshot: WorkspaceSnapshot = {
  workspaceId: 'ws-local',
  workspaceName: 'orca-plugins',
  workspacePath: '/workspace/orca-plugins',
  hostId: 'local',
  branch: 'main',
  statusKind: 'active',
  statusLabel: 'Active Joycraft workspace',
  statusDetail: '2 active features in docs/features.',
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
      statusKind: 'in-progress',
      statusLabel: 'In progress (1/2)',
      statusTone: 'accent',
      statusReason: '1 of 2 specs done, 1 todo.',
      decisions: {
        open: 0,
        clarified: 4,
        backlogged: 0,
        assigned: 0,
        discarded: 0,
        total: 4
      },
      specs: [
        {
          id: 1,
          file: '01-scanner.md',
          path: 'docs/features/joycraft-orca/specs/01-scanner.md',
          status: 'done',
          frontmatterStatus: 'done',
          drifted: false,
          driftReason: null,
          dependsOn: [],
          exists: true,
          error: null
        },
        {
          id: 2,
          file: '02-panel-ui.md',
          path: 'docs/features/joycraft-orca/specs/02-panel-ui.md',
          status: 'todo',
          frontmatterStatus: 'todo',
          drifted: false,
          driftReason: null,
          dependsOn: [1],
          exists: true,
          error: null
        }
      ],
      specCounts: { done: 1, inReview: 0, todo: 1, total: 2 },
      driftCount: 0,
      errors: [],
      questions: [],
      nextCommand: null,
      readyToArchive: false,
      lastModifiedAt: NOW - 120_000
    },
    {
      slug: 'openspec-orca',
      folder: 'docs/features/openspec-orca',
      briefPath: 'docs/features/openspec-orca/brief.md',
      queuePath: null,
      statusKind: 'blocked',
      statusLabel: 'Blocked (2 open)',
      statusTone: 'warning',
      statusReason: '2 open decisions blocking work.',
      decisions: {
        open: 2,
        clarified: 1,
        backlogged: 0,
        assigned: 0,
        discarded: 0,
        total: 3
      },
      specs: [],
      specCounts: { done: 0, inReview: 0, todo: 0, total: 0 },
      driftCount: 0,
      errors: [],
      questions: [],
      nextCommand: null,
      readyToArchive: false,
      lastModifiedAt: NOW - 600_000
    }
  ],
  archived: [
    {
      slug: '2026-12-01-initial-setup',
      folder: 'docs/archive/2026-12-01-initial-setup',
      briefPath: 'docs/archive/2026-12-01-initial-setup/brief.md',
      specPaths: ['docs/archive/2026-12-01-initial-setup/specs/01-bootstrap.md'],
      lastModifiedAt: NOW - 86_400_000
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
      {
        readWhen: 'Starting work or checking repository scope and package boundaries',
        path: 'docs/context/project.md',
        exists: true
      },
      {
        readWhen: 'Tracking proposed upstream feature requests for Joycraft',
        path: 'docs/context/joycraft-feature-requests.md',
        exists: true
      },
      {
        readWhen: 'Checking a broken reference example',
        path: 'docs/context/missing-guide.md',
        exists: false
      }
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
      cachedFetchedAt: NOW - 3_600_000,
      hosts: ['claude', 'codex', 'antigravity']
    },
    runtimeAvailable: true,
    worktrees: { owned: 0, prunable: 0, unknown: 0 }
  },
  activeServers: [],
  enriched: true,
  enrichmentError: null,
  scannedAt: NOW
}

const disagreementSnapshot: WorkspaceSnapshot = {
  ...activeSnapshot,
  statusDetail: '4 active features in docs/features.',
  features: [
    {
      slug: 'broken-brief',
      folder: 'docs/features/broken-brief',
      briefPath: 'docs/features/broken-brief/brief.md',
      queuePath: 'docs/features/broken-brief/specs/.joycraft-spec-queue.json',
      statusKind: 'error',
      statusLabel: 'Error',
      statusTone: 'danger',
      statusReason: 'Malformed decisions JSON in docs/features/broken-brief/brief.md',
      decisions: { open: 0, clarified: 0, backlogged: 0, assigned: 0, discarded: 0, total: 0 },
      specs: [
        {
          id: 1,
          file: '01-task.md',
          path: 'docs/features/broken-brief/specs/01-task.md',
          status: 'done',
          frontmatterStatus: 'todo',
          drifted: true,
          driftReason: 'Queue is "done" but frontmatter is "todo".',
          dependsOn: [],
          exists: true,
          error: null
        }
      ],
      specCounts: { done: 1, inReview: 0, todo: 0, total: 1 },
      driftCount: 1,
      errors: ['Malformed decisions JSON in docs/features/broken-brief/brief.md'],
      questions: [],
      nextCommand: null,
      readyToArchive: false,
      lastModifiedAt: NOW - 30_000
    },
    {
      slug: 'drifted-queue',
      folder: 'docs/features/drifted-queue',
      briefPath: 'docs/features/drifted-queue/brief.md',
      queuePath: 'docs/features/drifted-queue/specs/.joycraft-spec-queue.json',
      statusKind: 'drift',
      statusLabel: 'Drift (1 spec)',
      statusTone: 'warning',
      statusReason: 'Queue status disagrees with spec frontmatter on 1 spec.',
      decisions: { open: 2, clarified: 1, backlogged: 0, assigned: 0, discarded: 0, total: 3 },
      specs: [
        {
          id: 1,
          file: '01-api.md',
          path: 'docs/features/drifted-queue/specs/01-api.md',
          status: 'done',
          frontmatterStatus: 'in-review',
          drifted: true,
          driftReason: 'Queue is "done" but frontmatter is "in-review".',
          dependsOn: [],
          exists: true,
          error: null
        }
      ],
      specCounts: { done: 1, inReview: 0, todo: 0, total: 1 },
      driftCount: 1,
      errors: [],
      questions: [],
      nextCommand: null,
      readyToArchive: false,
      lastModifiedAt: NOW - 60_000
    },
    {
      slug: 'blocked-done-specs',
      folder: 'docs/features/blocked-done-specs',
      briefPath: 'docs/features/blocked-done-specs/brief.md',
      queuePath: 'docs/features/blocked-done-specs/specs/.joycraft-spec-queue.json',
      statusKind: 'blocked',
      statusLabel: 'Blocked (1 open)',
      statusTone: 'warning',
      statusReason: '1 open decision blocking work.',
      decisions: { open: 1, clarified: 2, backlogged: 0, assigned: 0, discarded: 0, total: 3 },
      specs: [],
      specCounts: { done: 2, inReview: 0, todo: 0, total: 2 },
      driftCount: 0,
      errors: [],
      questions: [],
      nextCommand: null,
      readyToArchive: false,
      lastModifiedAt: NOW - 90_000
    },
    {
      slug: 'ready-feature',
      folder: 'docs/features/ready-feature',
      briefPath: 'docs/features/ready-feature/brief.md',
      queuePath: 'docs/features/ready-feature/specs/.joycraft-spec-queue.json',
      statusKind: 'ready-to-archive',
      statusLabel: 'Ready to archive',
      statusTone: 'success',
      statusReason: 'All 2 specs done, 0 open decisions.',
      decisions: { open: 0, clarified: 2, backlogged: 0, assigned: 0, discarded: 0, total: 2 },
      specs: [],
      specCounts: { done: 2, inReview: 0, todo: 0, total: 2 },
      driftCount: 0,
      errors: [],
      questions: [],
      nextCommand: null,
      readyToArchive: true,
      lastModifiedAt: NOW - 120_000
    }
  ]
}

const notJoycraftSnapshot: WorkspaceSnapshot = {
  ...activeSnapshot,
  statusKind: 'not-joycraft',
  statusLabel: 'Not a Joycraft workspace',
  statusDetail: 'No .joycraft/ folder found in this workspace.',
  configPath: null,
  features: [],
  archived: [],
  context: {
    agentsPath: 'AGENTS.md',
    agentsExists: false,
    joycraftYamlPath: 'joycraft.yaml',
    joycraftYamlExists: false,
    contextDir: 'docs/context',
    hasContextMapHeading: false,
    rows: [],
    missingCount: 0
  },
  health: {
    wiringStatus: 'unavailable',
    wiringFindings: [],
    wiringAdvice: [],
    wiringError: null,
    update: {
      installedVersion: null,
      cachedLatestVersion: null,
      updateAvailable: false,
      cachedSummary: null,
      cachedFetchedAt: null,
      hosts: []
    },
    runtimeAvailable: false,
    worktrees: null
  }
}

const configErrorSnapshot: WorkspaceSnapshot = {
  ...notJoycraftSnapshot,
  statusKind: 'config-error',
  statusLabel: 'Config error',
  statusDetail: 'joycraft.yaml line 4: unknown setting "pathz"',
  configError: 'joycraft.yaml line 4: unknown setting "pathz"',
  configPath: 'joycraft.yaml'
}

export default defineCheck({
  active: {
    requests: {
      'joycraft.snapshot': activeSnapshot,
      'joycraft.watch.stop': { ok: true }
    }
  },
  empty: {
    requests: {
      'joycraft.snapshot': notJoycraftSnapshot,
      'joycraft.watch.stop': { ok: true }
    }
  },
  disagreement: {
    requests: {
      'joycraft.snapshot': disagreementSnapshot,
      'joycraft.watch.stop': { ok: true }
    }
  },
  remote: {
    results: {
      'workspace.readContext': {
        workspaceId: 'ws-ssh',
        branch: 'main',
        displayName: 'remote-prod',
        terminals: []
      },
      'workspace.list': {
        workspaces: [
          {
            id: 'ws-ssh',
            kind: 'folder',
            name: 'remote-prod',
            path: '/srv/remote-prod',
            branch: 'main',
            hostId: 'ssh:example-host'
          }
        ],
        truncated: false
      }
    }
  },
  configError: {
    requests: {
      'joycraft.snapshot': configErrorSnapshot,
      'joycraft.watch.stop': { ok: true }
    }
  }
})
