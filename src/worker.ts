import { existsSync, watch, type FSWatcher } from 'node:fs'
import type { OrcaWorkerApi } from 'orca/worker'
import { ArtifactServerManager } from './artifact-server.ts'
import {
  enrichWorkspaceWithCli,
  isLocalWorkspace,
  normalizePosixRel,
  resolveInsideRoot,
  runCleanupCheck,
  scanWorkspaceFast,
  type WorkspaceTarget
} from './joycraft.ts'
import type { JoycraftPaths, WorkspaceSnapshot } from './protocol.ts'

type WorkerState = {
  orca: OrcaWorkerApi
  artifactManager: ArtifactServerManager
  currentWorkspaceId: string | null
  currentWorkspaceRoot: string | null
  panelOpen: boolean
  watchEnabled: boolean
  watchers: FSWatcher[]
  watchedRoot: string | null
  debounceTimer: ReturnType<typeof setTimeout> | null
  refreshAbort: AbortController | null
  disposables: Array<{ dispose(): void }>
}

let state: WorkerState | null = null

function stopWatchers(s: WorkerState | null): void {
  if (!s) return
  if (s.debounceTimer) {
    clearTimeout(s.debounceTimer)
    s.debounceTimer = null
  }
  for (const watcher of s.watchers) {
    try {
      watcher.close()
    } catch {
      // ignore close errors
    }
  }
  s.watchers = []
  s.watchedRoot = null
}

function attachWatcher(
  targetPath: string,
  recursive: boolean,
  onEvent: (filename: string | null) => void
): FSWatcher | null {
  if (!existsSync(targetPath)) return null
  try {
    const w = watch(targetPath, { recursive }, (_eventType, filename) => {
      onEvent(filename ? String(filename) : null)
    })
    w.on('error', () => {
      // swallow watcher errors when directories are removed externally
    })
    return w
  } catch {
    if (!recursive) return null
    try {
      const w = watch(targetPath, { recursive: false }, (_eventType, filename) => {
        onEvent(filename ? String(filename) : null)
      })
      w.on('error', () => {})
      return w
    } catch {
      return null
    }
  }
}

function startWatchers(s: WorkerState, root: string, paths: JoycraftPaths): void {
  if (s.watchedRoot === root && s.watchers.length > 0) return
  stopWatchers(s)
  s.watchedRoot = root

  const scheduleRefresh = () => {
    if (s.debounceTimer) clearTimeout(s.debounceTimer)
    s.debounceTimer = setTimeout(() => {
      s.debounceTimer = null
      void pushRefreshedSnapshot(s)
    }, 350)
    s.debounceTimer.unref?.()
  }

  const rootWatcher = attachWatcher(root, false, (filename) => {
    if (
      !filename ||
      filename === 'joycraft.yaml' ||
      filename === 'AGENTS.md' ||
      filename === '.joycraft'
    ) {
      scheduleRefresh()
    }
  })
  if (rootWatcher) s.watchers.push(rootWatcher)

  const featuresAbs = resolveInsideRoot(root, paths.features)
  if (featuresAbs) {
    const w = attachWatcher(featuresAbs, true, () => scheduleRefresh())
    if (w) s.watchers.push(w)
  }

  const archiveAbs = resolveInsideRoot(root, paths.archive)
  if (archiveAbs) {
    const w = attachWatcher(archiveAbs, true, () => scheduleRefresh())
    if (w) s.watchers.push(w)
  }

  const contextAbs = resolveInsideRoot(root, paths.context)
  if (contextAbs) {
    const w = attachWatcher(contextAbs, false, () => scheduleRefresh())
    if (w) s.watchers.push(w)
  }
}

async function resolveWorkspaceTarget(
  orca: OrcaWorkerApi,
  requestedWorkspaceId?: string | null
): Promise<WorkspaceTarget> {
  const [context, listRes] = await Promise.all([
    orca.host.call('workspace.readContext'),
    orca.host.call('workspace.list')
  ])

  const targetId = requestedWorkspaceId ?? context?.workspaceId ?? null
  if (!targetId) {
    return {
      workspaceId: null,
      workspaceName: context?.displayName ?? null,
      workspacePath: null,
      hostId: null,
      branch: context?.branch ?? null
    }
  }

  const match = listRes.workspaces.find((ws) => ws.id === targetId)
  if (!match) {
    return {
      workspaceId: targetId,
      workspaceName: context?.displayName ?? null,
      workspacePath: null,
      hostId: null,
      branch: context?.branch ?? null
    }
  }

  return {
    workspaceId: match.id,
    workspaceName: match.name || context?.displayName || null,
    workspacePath: match.path,
    hostId: match.hostId ?? null,
    branch: match.branch ?? context?.branch ?? null
  }
}

async function pushRefreshedSnapshot(s: WorkerState): Promise<void> {
  if (state !== s) return
  if (s.refreshAbort) s.refreshAbort.abort()
  const controller = new AbortController()
  s.refreshAbort = controller

  try {
    const target = await resolveWorkspaceTarget(s.orca)
    if (controller.signal.aborted || state !== s) return
    const servers = target.workspacePath
      ? s.artifactManager.list(target.workspacePath)
      : []
    const fast = await scanWorkspaceFast(target, servers)
    if (controller.signal.aborted || state !== s) return
    s.orca.panels.post('joycraft.updated', fast)

    if (fast.health.runtimeAvailable && fast.statusKind === 'active') {
      const enriched = await enrichWorkspaceWithCli(fast, { signal: controller.signal })
      if (controller.signal.aborted || state !== s) return
      s.orca.panels.post('joycraft.updated', enriched)
    }
  } catch (err) {
    if (!controller.signal.aborted) {
      s.orca.log(`Refresh failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  if (state) deactivate()

  const artifactManager = new ArtifactServerManager({
    onChange: () => {
      if (state && state.orca === orca) {
        const activeServers = state.currentWorkspaceRoot
          ? state.artifactManager.list(state.currentWorkspaceRoot)
          : state.artifactManager.list()
        orca.panels.post('joycraft.servers', { activeServers })
      }
    }
  })

  const s: WorkerState = {
    orca,
    artifactManager,
    currentWorkspaceId: null,
    currentWorkspaceRoot: null,
    panelOpen: false,
    watchEnabled: false,
    watchers: [],
    watchedRoot: null,
    debounceTimer: null,
    refreshAbort: null,
    disposables: []
  }
  state = s

  s.disposables.push(
    orca.events.on('workspace.changed', async (payload) => {
      if (state !== s) return
      const nextId = payload.context?.workspaceId ?? null
      if (nextId === s.currentWorkspaceId) return

      const prevRoot = s.currentWorkspaceRoot
      s.currentWorkspaceId = nextId
      stopWatchers(s)
      if (s.refreshAbort) {
        s.refreshAbort.abort()
        s.refreshAbort = null
      }
      if (prevRoot) {
        s.artifactManager.stopForWorkspace(prevRoot)
      }

      if (!s.panelOpen) {
        s.currentWorkspaceRoot = null
        return
      }

      const controller = new AbortController()
      s.refreshAbort = controller

      try {
        const target = await resolveWorkspaceTarget(orca, nextId)
        if (controller.signal.aborted || state !== s) return
        s.currentWorkspaceRoot = target.workspacePath
        const fast = await scanWorkspaceFast(
          target,
          target.workspacePath ? s.artifactManager.list(target.workspacePath) : []
        )
        if (controller.signal.aborted || state !== s) return
        orca.panels.post('joycraft.updated', fast)

        if (fast.statusKind === 'active' && fast.workspacePath) {
          if (s.watchEnabled) {
            startWatchers(s, fast.workspacePath, fast.paths)
          }
          if (fast.health.runtimeAvailable) {
            const enriched = await enrichWorkspaceWithCli(fast, { signal: controller.signal })
            if (controller.signal.aborted || state !== s || s.currentWorkspaceId !== nextId) return
            orca.panels.post('joycraft.updated', enriched)
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          orca.log(`workspace.changed scan failed: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
    })
  )

  s.disposables.push(
    orca.panels.handle('joycraft.snapshot', async (input) => {
      s.panelOpen = true
      const target = await resolveWorkspaceTarget(orca)
      const switched =
        s.currentWorkspaceId !== null && s.currentWorkspaceId !== target.workspaceId
      if (switched && s.currentWorkspaceRoot) {
        s.artifactManager.stopForWorkspace(s.currentWorkspaceRoot)
        stopWatchers(s)
      }
      s.currentWorkspaceId = target.workspaceId
      s.currentWorkspaceRoot = target.workspacePath

      const servers = target.workspacePath
        ? s.artifactManager.list(target.workspacePath)
        : []
      const snapshot: WorkspaceSnapshot = await scanWorkspaceFast(target, servers)

      if (input?.watch === true) {
        s.watchEnabled = true
        if (snapshot.statusKind === 'active' && snapshot.workspacePath) {
          startWatchers(s, snapshot.workspacePath, snapshot.paths)
        } else {
          stopWatchers(s)
        }
      } else if (input?.watch === false) {
        s.watchEnabled = false
        stopWatchers(s)
      }

      return snapshot
    })
  )

  s.disposables.push(
    orca.panels.handle('joycraft.enrich', async (input, { signal }) => {
      const target = await resolveWorkspaceTarget(orca, input?.workspaceId)
      const servers = target.workspacePath
        ? s.artifactManager.list(target.workspacePath)
        : []
      const fast = await scanWorkspaceFast(target, servers)
      return enrichWorkspaceWithCli(fast, { signal })
    })
  )

  s.disposables.push(
    orca.panels.handle('joycraft.runCleanup', async (input, { signal }) => {
      const target = await resolveWorkspaceTarget(orca, input?.workspaceId)
      if (!isLocalWorkspace(target.hostId, target.workspacePath) || !target.workspacePath) {
        return {
          status: 'error',
          exitCode: null,
          counts: {},
          findings: [],
          skipped: [],
          error: 'Cleanup check requires a local Joycraft workspace.',
          ranAt: Date.now()
        }
      }
      return runCleanupCheck(target.workspacePath, { signal })
    })
  )

  s.disposables.push(
    orca.panels.handle('joycraft.openFile', async (input) => {
      const cleanPath = normalizePosixRel(input.path)
      if (!cleanPath) {
        const err = new Error(`Invalid file path: ${input.path}`) as Error & { code?: string }
        err.code = 'invalid_params'
        throw err
      }
      const res = await orca.host.call('editor.open', {
        workspaceId: input.workspaceId,
        path: cleanPath
      })
      return { opened: res.opened }
    })
  )

  s.disposables.push(
    orca.panels.handle('joycraft.artifact.start', async (input, { signal }) => {
      const target = await resolveWorkspaceTarget(orca, input.workspaceId)
      if (!isLocalWorkspace(target.hostId, target.workspacePath) || !target.workspacePath) {
        const err = new Error('Artifact pages require a local desktop workspace.') as Error & {
          code?: string
        }
        err.code = 'action_failed'
        throw err
      }
      const server = await s.artifactManager.start({
        root: target.workspacePath,
        mode: input.mode,
        path: input.path,
        label: input.label,
        signal
      })
      return {
        server,
        activeServers: s.artifactManager.list(target.workspacePath)
      }
    })
  )

  s.disposables.push(
    orca.panels.handle('joycraft.artifact.stop', async (input) => {
      const stopped = input.targetKey
        ? s.artifactManager.stop(input.targetKey)
        : s.artifactManager.stopAll() > 0
      const activeServers = s.currentWorkspaceRoot
        ? s.artifactManager.list(s.currentWorkspaceRoot)
        : s.artifactManager.list()
      return { stopped, activeServers }
    })
  )

  s.disposables.push(
    orca.panels.handle('joycraft.watch.stop', async () => {
      s.panelOpen = false
      s.watchEnabled = false
      if (s.refreshAbort) {
        s.refreshAbort.abort()
        s.refreshAbort = null
      }
      stopWatchers(s)
      return { ok: true }
    })
  )
}

export function deactivate(): void {
  const s = state
  state = null
  if (!s) return
  if (s.refreshAbort) {
    s.refreshAbort.abort()
    s.refreshAbort = null
  }
  stopWatchers(s)
  s.artifactManager.stopAll(true)
  for (const d of s.disposables) {
    try {
      d.dispose()
    } catch {
      // ignore dispose errors
    }
  }
  s.disposables = []
}
