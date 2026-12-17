// Shared panel <-> worker contract and plain-JSON snapshot types.

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export type WorkspaceStatusKind =
  | 'no-workspace'
  | 'not-joycraft'
  | 'remote-unsupported'
  | 'config-error'
  | 'active'

export type FeatureStatusKind =
  | 'error'
  | 'drift'
  | 'blocked'
  | 'in-review'
  | 'in-progress'
  | 'ready-to-archive'
  | 'brief-only'

export type SpecStatus = 'todo' | 'in-review' | 'done'

export type DecisionCounts = {
  open: number
  clarified: number
  backlogged: number
  assigned: number
  discarded: number
  total: number
}

export type SpecCounts = {
  done: number
  inReview: number
  todo: number
  total: number
}

export type FeatureSpecItem = {
  id: number
  file: string
  path: string
  status: SpecStatus
  frontmatterStatus: string | null
  drifted: boolean
  driftReason: string | null
  dependsOn: number[]
  exists: boolean
  error: string | null
}

export type FeatureQuestion = {
  specId: number
  class: 'follow-up' | 'decision-needed'
  id: string
  summary: string
  at: string | null
}

export type FeatureItem = {
  slug: string
  folder: string
  briefPath: string | null
  queuePath: string | null
  statusKind: FeatureStatusKind
  statusLabel: string
  statusTone: Tone
  statusReason: string
  decisions: DecisionCounts
  specs: FeatureSpecItem[]
  specCounts: SpecCounts
  driftCount: number
  errors: string[]
  questions: FeatureQuestion[]
  nextCommand: string | null
  readyToArchive: boolean
  lastModifiedAt: number
}

export type ArchiveFeatureItem = {
  slug: string
  folder: string
  briefPath: string | null
  specPaths: string[]
  lastModifiedAt: number
}

export type ContextMapRow = {
  readWhen: string
  path: string
  exists: boolean
}

export type ContextOverview = {
  agentsPath: string
  agentsExists: boolean
  joycraftYamlPath: string
  joycraftYamlExists: boolean
  contextDir: string
  hasContextMapHeading: boolean
  rows: ContextMapRow[]
  missingCount: number
}

export type WiringFinding = {
  check: string
  path: string | null
  line: number | null
  detail: string
  fix: string | null
}

export type CleanupFinding = {
  check: string
  path: string | null
  line: number | null
  detail: string
  fix: string | null
}

export type CleanupResult = {
  status: 'idle' | 'ok' | 'findings' | 'error'
  exitCode: number | null
  counts: Record<string, number>
  findings: CleanupFinding[]
  skipped: string[]
  error: string | null
  ranAt: number
}

export type UpdateInfo = {
  installedVersion: string | null
  cachedLatestVersion: string | null
  updateAvailable: boolean
  cachedSummary: string | null
  cachedFetchedAt: number | null
  hosts: string[]
}

export type WorktreeCounts = {
  owned: number
  prunable: number
  unknown: number
}

export type HealthOverview = {
  wiringStatus: 'pending' | 'wired' | 'unwired' | 'unavailable' | 'error'
  wiringFindings: WiringFinding[]
  wiringAdvice: WiringFinding[]
  wiringError: string | null
  update: UpdateInfo
  runtimeAvailable: boolean
  worktrees: WorktreeCounts | null
}

export type ActiveArtifactServer = {
  targetKey: string
  mode: 'brief' | 'doc'
  targetPath: string
  label: string
  url: string
  pid: number | null
  startedAt: number
}

export type JoycraftPaths = {
  features: string
  archive: string
  context: string
}

export type WorkspaceSnapshot = {
  workspaceId: string | null
  workspaceName: string | null
  workspacePath: string | null
  hostId: string | null
  branch: string | null
  statusKind: WorkspaceStatusKind
  statusLabel: string
  statusDetail: string
  configError: string | null
  configPath: string | null
  paths: JoycraftPaths
  features: FeatureItem[]
  archived: ArchiveFeatureItem[]
  context: ContextOverview
  health: HealthOverview
  activeServers: ActiveArtifactServer[]
  enriched: boolean
  enrichmentError: string | null
  scannedAt: number
}

declare module 'orca' {
  interface PluginRequests {
    'joycraft.snapshot': {
      input?: { watch?: boolean; workspaceId?: string | null }
      output: WorkspaceSnapshot
    }
    'joycraft.enrich': {
      input?: { workspaceId?: string | null }
      output: WorkspaceSnapshot
    }
    'joycraft.runCleanup': {
      input?: { workspaceId?: string | null }
      output: CleanupResult
    }
    'joycraft.openFile': {
      input: { workspaceId: string; path: string }
      output: { opened: boolean }
    }
    'joycraft.artifact.start': {
      input: { workspaceId: string; mode: 'brief' | 'doc'; path: string; label?: string }
      output: { server: ActiveArtifactServer; activeServers: ActiveArtifactServer[] }
    }
    'joycraft.artifact.stop': {
      input: { targetKey?: string }
      output: { stopped: boolean; activeServers: ActiveArtifactServer[] }
    }
    'joycraft.watch.stop': {
      input?: { reason?: string }
      output: { ok: boolean }
    }
  }

  interface PluginPanelEvents {
    'joycraft.updated': WorkspaceSnapshot
    'joycraft.servers': { activeServers: ActiveArtifactServer[] }
  }
}
