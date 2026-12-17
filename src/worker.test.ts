import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, assert, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import * as workerMain from './worker.ts'

const tempDirs: string[] = []
let activeWorker: TestWorker | undefined

function createJoycraftFixture(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'joycraft-worker-test-'))
  tempDirs.push(root)
  mkdirSync(path.join(root, '.joycraft'), { recursive: true })
  mkdirSync(path.join(root, 'docs/features/demo'), { recursive: true })
  mkdirSync(path.join(root, 'docs/context'), { recursive: true })
  writeFileSync(
    path.join(root, '.joycraft/installation.json'),
    JSON.stringify({ schemaVersion: 1, joycraft: '1.14.3', hosts: ['claude'] })
  )
  writeFileSync(
    path.join(root, 'docs/features/demo/brief.md'),
    '---\nfeature: demo\ndecisions: [{"id":"q1","status":"open"}]\n---\n# Demo\n'
  )
  writeFileSync(path.join(root, 'docs/context/project.md'), '# Project\n')
  writeFileSync(
    path.join(root, 'AGENTS.md'),
    '# Repo\n\n## Context Map\n\n| Read when | Document |\n|---|---|\n| Always | [docs/context/project.md](docs/context/project.md) |\n'
  )
  return root
}

afterEach(async () => {
  if (activeWorker) {
    await activeWorker.deactivate()
    activeWorker = undefined
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

test('snapshots local Joycraft workspace and opens files via editor.open', async () => {
  const root = createJoycraftFixture()
  const host = mockHost({
    capabilities: ['workspace:read', 'workspace:write'],
    results: {
      'workspace.readContext': {
        workspaceId: 'ws-local',
        branch: 'main',
        displayName: 'demo-repo',
        terminals: []
      },
      'workspace.list': {
        workspaces: [
          {
            id: 'ws-local',
            kind: 'folder',
            name: 'demo-repo',
            path: root,
            branch: 'main',
            hostId: 'local'
          }
        ],
        truncated: false
      },
      'editor.open': { opened: true }
    }
  })

  activeWorker = await mountWorker(workerMain, { host })
  const snap = await activeWorker.request('joycraft.snapshot', { watch: false })
  assert.equal(snap.statusKind, 'active')
  assert.equal(snap.features.length, 1)
  assert.equal(snap.features[0].statusKind, 'blocked')
  assert.equal(snap.context.rows.length, 1)
  assert.equal(snap.context.rows[0].exists, true)

  const opened = await activeWorker.request('joycraft.openFile', {
    workspaceId: 'ws-local',
    path: 'docs/features/demo/brief.md'
  })
  assert.equal(opened.opened, true)
  assert.equal(activeWorker.host.callsOf('editor.open').length, 1)

  await assert.rejects(
    () =>
      activeWorker!.request('joycraft.openFile', {
        workspaceId: 'ws-local',
        path: '../outside.md'
      }),
    /Invalid file path/
  )

  assert.deepEqual(activeWorker.refusals, [])
})

test('reports remote workspace as unsupported and reacts to workspace.changed', async () => {
  const root = createJoycraftFixture()
  const host = mockHost({
    capabilities: ['workspace:read', 'workspace:write'],
    results: {
      'workspace.readContext': {
        workspaceId: 'ws-ssh',
        branch: 'main',
        displayName: 'remote-box',
        terminals: []
      },
      'workspace.list': {
        workspaces: [
          {
            id: 'ws-ssh',
            kind: 'folder',
            name: 'remote-box',
            path: '/srv/remote-box',
            branch: 'main',
            hostId: 'ssh:example-host'
          },
          {
            id: 'ws-local',
            kind: 'folder',
            name: 'local-box',
            path: root,
            branch: 'main',
            hostId: 'local'
          }
        ],
        truncated: false
      }
    }
  })

  activeWorker = await mountWorker(workerMain, { host })
  const remoteSnap = await activeWorker.request('joycraft.snapshot', { watch: false })
  assert.equal(remoteSnap.statusKind, 'remote-unsupported')

  await activeWorker.emit('workspace.changed', {
    context: {
      workspaceId: 'ws-local',
      branch: 'main',
      displayName: 'local-box',
      terminals: []
    }
  })

  const updatedPosts = activeWorker.posts.filter((p) => p.event === 'joycraft.updated')
  assert.ok(updatedPosts.length >= 1)
  const latest = updatedPosts.at(-1)!.payload as { statusKind: string }
  assert.equal(latest.statusKind, 'active')
  assert.deepEqual(activeWorker.refusals, [])
})

test('watch.stop prevents workspace.changed from scanning or posting while panel is closed', async () => {
  const rootA = createJoycraftFixture()
  const rootB = createJoycraftFixture()
  const host = mockHost({
    capabilities: ['workspace:read', 'workspace:write'],
    results: {
      'workspace.readContext': {
        workspaceId: 'ws-a',
        branch: 'main',
        displayName: 'repo-a',
        terminals: []
      },
      'workspace.list': {
        workspaces: [
          { id: 'ws-a', kind: 'folder', name: 'repo-a', path: rootA, branch: 'main', hostId: 'local' },
          { id: 'ws-b', kind: 'folder', name: 'repo-b', path: rootB, branch: 'main', hostId: 'local' }
        ],
        truncated: false
      }
    }
  })

  activeWorker = await mountWorker(workerMain, { host })
  await activeWorker.request('joycraft.snapshot', { watch: true })
  const stopRes = await activeWorker.request('joycraft.watch.stop', { reason: 'panel-closed' })
  assert.equal(stopRes.ok, true)

  const postsBefore = activeWorker.posts.filter((p) => p.event === 'joycraft.updated').length
  await activeWorker.emit('workspace.changed', {
    context: { workspaceId: 'ws-b', branch: 'main', displayName: 'repo-b', terminals: [] }
  })
  const postsAfter = activeWorker.posts.filter((p) => p.event === 'joycraft.updated').length
  assert.equal(postsAfter, postsBefore)
  assert.deepEqual(activeWorker.refusals, [])
})

test('artifact start/stop, enrich, runCleanup, remote rejection, and workspace-switch server cleanup', async () => {
  const rootA = createJoycraftFixture()
  const rootB = createJoycraftFixture()
  mkdirSync(path.join(rootA, '.joycraft/runtime/artifacts'), { recursive: true })
  writeFileSync(
    path.join(rootA, '.joycraft/runtime/artifacts/cli.mjs'),
    `process.stdout.write('Artifact: http://127.0.0.1:42999\\n')\nconst t = setInterval(() => {}, 1000)\nprocess.on('SIGTERM', () => { clearInterval(t); process.exit(0) })\n`
  )
  writeFileSync(
    path.join(rootA, '.joycraft/runtime/config.mjs'),
    `console.log(JSON.stringify({ source: 'defaults', paths: { features: 'docs/features', archive: 'docs/archive', context: 'docs/context' } }))\n`
  )
  writeFileSync(
    path.join(rootA, '.joycraft/runtime/status.mjs'),
    `console.log(JSON.stringify({ features: [], drift: [], problems: [], questions: [] }))\n`
  )
  writeFileSync(
    path.join(rootA, '.joycraft/runtime/wiring.mjs'),
    `console.log(JSON.stringify({ wired: true, findings: [], advice: [] }))\n`
  )
  writeFileSync(
    path.join(rootA, '.joycraft/runtime/cleanup.mjs'),
    `console.log(JSON.stringify({ counts: {}, findings: [], skipped: [] }))\n`
  )

  const host = mockHost({
    capabilities: ['workspace:read', 'workspace:write'],
    results: {
      'workspace.readContext': {
        workspaceId: 'ws-a',
        branch: 'main',
        displayName: 'repo-a',
        terminals: []
      },
      'workspace.list': {
        workspaces: [
          { id: 'ws-a', kind: 'folder', name: 'repo-a', path: rootA, branch: 'main', hostId: 'local' },
          { id: 'ws-b', kind: 'folder', name: 'repo-b', path: rootB, branch: 'main', hostId: 'local' },
          { id: 'ws-ssh', kind: 'folder', name: 'remote', path: '/srv/app', branch: 'main', hostId: 'ssh:box' }
        ],
        truncated: false
      }
    }
  })

  activeWorker = await mountWorker(workerMain, { host })
  await activeWorker.request('joycraft.snapshot', { watch: false })

  const enriched = await activeWorker.request('joycraft.enrich', { workspaceId: 'ws-a' })
  assert.equal(enriched.enriched, true)
  assert.equal(enriched.health.wiringStatus, 'wired')

  const cleanup = await activeWorker.request('joycraft.runCleanup', { workspaceId: 'ws-a' })
  assert.equal(cleanup.status, 'ok')
  assert.equal(cleanup.exitCode, 0)

  const remoteCleanup = await activeWorker.request('joycraft.runCleanup', { workspaceId: 'ws-ssh' })
  assert.equal(remoteCleanup.status, 'error')
  assert.match(remoteCleanup.error ?? '', /local Joycraft workspace/i)

  await assert.rejects(
    () =>
      activeWorker!.request('joycraft.artifact.start', {
        workspaceId: 'ws-ssh',
        mode: 'brief',
        path: 'docs/features/demo/brief.md'
      }),
    /local desktop workspace/i
  )

  const started = await activeWorker.request('joycraft.artifact.start', {
    workspaceId: 'ws-a',
    mode: 'brief',
    path: 'docs/features/demo/brief.md',
    label: 'demo'
  })
  assert.equal(started.server.url, 'http://127.0.0.1:42999')
  assert.equal(started.activeServers.length, 1)

  // Switching workspaces stops previous workspace's artifact server automatically
  await activeWorker.emit('workspace.changed', {
    context: { workspaceId: 'ws-b', branch: 'main', displayName: 'repo-b', terminals: [] }
  })
  const serverPosts = activeWorker.posts.filter((p) => p.event === 'joycraft.servers')
  const latestServers = serverPosts.at(-1)?.payload as { activeServers: unknown[] } | undefined
  assert.ok(latestServers)
  assert.equal(latestServers.activeServers.length, 0)

  const stopRes = await activeWorker.request('joycraft.artifact.stop', {})
  assert.equal(stopRes.stopped, false)
  assert.deepEqual(activeWorker.refusals, [])
})
