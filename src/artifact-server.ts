import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { ActiveArtifactServer } from './protocol.ts'
import { normalizePosixRel, resolveInsideRoot } from './joycraft.ts'

const ARTIFACT_URL_RE = /(http:\/\/(?:127\.0\.0\.1|localhost):\d+(?:\/[^\s]*)?)/

type ManagedServer = {
  root: string
  info: ActiveArtifactServer
  child: ChildProcess
}

export type StartArtifactParams = {
  root: string
  mode: 'brief' | 'doc'
  path: string
  label?: string
  signal?: AbortSignal
  startupTimeoutMs?: number
}

export class ArtifactServerManager {
  private readonly servers = new Map<string, ManagedServer>()
  private readonly onChange?: (servers: ActiveArtifactServer[]) => void
  private readonly spawnFn: typeof spawn

  constructor(options: {
    onChange?: (servers: ActiveArtifactServer[]) => void
    spawnFn?: typeof spawn
  } = {}) {
    this.onChange = options.onChange
    this.spawnFn = options.spawnFn ?? spawn
  }

  list(root?: string): ActiveArtifactServer[] {
    const out: ActiveArtifactServer[] = []
    for (const entry of this.servers.values()) {
      if (!root || entry.root === root) out.push({ ...entry.info })
    }
    return out
  }

  private emitChange(): void {
    if (this.onChange) this.onChange(this.list())
  }

  async start(params: StartArtifactParams): Promise<ActiveArtifactServer> {
    const normalizedPath = normalizePosixRel(params.path)
    if (!normalizedPath) {
      throw new Error(`Invalid project-relative path: ${params.path}`)
    }
    const targetAbs = resolveInsideRoot(params.root, normalizedPath)
    if (!targetAbs || !existsSync(targetAbs)) {
      throw new Error(`Target file not found: ${normalizedPath}`)
    }
    const cliAbs = resolveInsideRoot(params.root, '.joycraft/runtime/artifacts/cli.mjs')
    if (!cliAbs || !existsSync(cliAbs)) {
      throw new Error('Joycraft artifact engine (.joycraft/runtime/artifacts/cli.mjs) not found.')
    }

    const targetKey = `${params.root}::${params.mode}::${normalizedPath}`
    const existing = this.servers.get(targetKey)
    if (existing && existing.child.exitCode === null && !existing.child.killed) {
      return { ...existing.info }
    }

    const flag = params.mode === 'brief' ? '--brief' : '--doc'
    const argv = [cliAbs, 'serve', flag, normalizedPath]
    const child = this.spawnFn('node', argv, {
      cwd: params.root,
      stdio: ['ignore', 'pipe', 'pipe']
    })

    const startupTimeoutMs = params.startupTimeoutMs ?? 10_000

    return new Promise<ActiveArtifactServer>((resolve, reject) => {
      let settled = false
      let stdoutBuf = ''
      let stderrBuf = ''

      const cleanupListeners = () => {
        clearTimeout(timer)
        params.signal?.removeEventListener('abort', onAbort)
      }

      const fail = (message: string) => {
        if (settled) return
        settled = true
        cleanupListeners()
        this.terminateChild(child)
        reject(new Error(message))
      }

      const onAbort = () => fail('Artifact server startup cancelled.')
      if (params.signal) {
        if (params.signal.aborted) {
          onAbort()
          return
        }
        params.signal.addEventListener('abort', onAbort, { once: true })
      }

      const timer = setTimeout(() => {
        fail(`Timed out waiting for Joycraft artifact server URL after ${startupTimeoutMs}ms.`)
      }, startupTimeoutMs)
      timer.unref?.()

      const tryMatchUrl = (text: string) => {
        const match = ARTIFACT_URL_RE.exec(text)
        if (match && !settled) {
          settled = true
          cleanupListeners()
          const info: ActiveArtifactServer = {
            targetKey,
            mode: params.mode,
            targetPath: normalizedPath,
            label: params.label?.trim() || normalizedPath,
            url: match[1],
            pid: child.pid ?? null,
            startedAt: Date.now()
          }
          this.servers.set(targetKey, { root: params.root, info, child })
          this.emitChange()
          resolve({ ...info })
        }
      }

      child.stdout?.on('data', (chunk: Buffer | string) => {
        stdoutBuf += String(chunk)
        tryMatchUrl(stdoutBuf)
      })

      child.stderr?.on('data', (chunk: Buffer | string) => {
        stderrBuf += String(chunk)
        tryMatchUrl(stderrBuf)
      })

      child.on('error', (err) => {
        fail(`Failed to start Joycraft artifact server: ${err.message}`)
      })

      child.on('exit', (code, signal) => {
        const hadEntry = this.servers.delete(targetKey)
        if (hadEntry) this.emitChange()
        if (!settled) {
          const detail = stderrBuf.trim() || `exited with code ${code ?? 'null'} (${signal ?? 'none'})`
          fail(`Joycraft artifact server stopped before printing URL: ${detail}`)
        }
      })
    })
  }

  stop(targetKey: string): boolean {
    const entry = this.servers.get(targetKey)
    if (!entry) return false
    this.servers.delete(targetKey)
    this.terminateChild(entry.child)
    this.emitChange()
    return true
  }

  stopForWorkspace(root: string): number {
    let count = 0
    for (const [key, entry] of [...this.servers.entries()]) {
      if (entry.root === root) {
        this.servers.delete(key)
        this.terminateChild(entry.child)
        count += 1
      }
    }
    if (count > 0) this.emitChange()
    return count
  }

  stopAll(force = false): number {
    let count = 0
    for (const [key, entry] of [...this.servers.entries()]) {
      this.servers.delete(key)
      this.terminateChild(entry.child, force)
      count += 1
    }
    if (count > 0) this.emitChange()
    return count
  }

  private terminateChild(child: ChildProcess, force = false): void {
    child.stdout?.destroy()
    child.stderr?.destroy()
    child.unref?.()
    if (child.exitCode !== null || child.killed) return
    try {
      child.kill(force ? 'SIGKILL' : 'SIGTERM')
    } catch {
      return
    }
    if (force) return
    const forceKill = setTimeout(() => {
      if (child.exitCode === null) {
        try {
          child.kill('SIGKILL')
        } catch {
          // already exited
        }
      }
    }, 500)
    forceKill.unref?.()
  }
}
