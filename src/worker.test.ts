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
