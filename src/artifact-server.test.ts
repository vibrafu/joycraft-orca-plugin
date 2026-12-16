import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, assert, test } from 'orca/testing'
import { ArtifactServerManager } from './artifact-server.ts'

const tempDirs: string[] = []
const managers: ArtifactServerManager[] = []

function makeWorkspaceWithStubCli(cliSource: string): string {
  const root = mkdtempSync(path.join(tmpdir(), 'joycraft-artifact-test-'))
  tempDirs.push(root)
  mkdirSync(path.join(root, '.joycraft/runtime/artifacts'), { recursive: true })
  mkdirSync(path.join(root, 'docs/features/demo'), { recursive: true })
  writeFileSync(path.join(root, '.joycraft/runtime/artifacts/cli.mjs'), cliSource)
  writeFileSync(path.join(root, 'docs/features/demo/brief.md'), '# Demo\n')
  return root
}

afterEach(() => {
  while (managers.length > 0) {
    managers.pop()!.stopAll()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

test('starts artifact server, parses URL, reuses existing instance, and stops cleanly', async () => {
  const root = makeWorkspaceWithStubCli(`
    process.stdout.write('Artifact: http://127.0.0.1:41234\\n')
    const timer = setInterval(() => {}, 1000)
    process.on('SIGTERM', () => { clearInterval(timer); process.exit(0) })
  `)

  const changeEvents: number[] = []
  const manager = new ArtifactServerManager({
    onChange: (list) => changeEvents.push(list.length)
  })
  managers.push(manager)

  const first = await manager.start({
    root,
    mode: 'brief',
    path: 'docs/features/demo/brief.md',
    label: 'demo'
  })
  assert.equal(first.url, 'http://127.0.0.1:41234')
  assert.equal(first.mode, 'brief')
  assert.equal(manager.list(root).length, 1)

  // Calling start again for the same target reuses the running process
  const second = await manager.start({
    root,
    mode: 'brief',
    path: 'docs/features/demo/brief.md',
    label: 'demo'
  })
  assert.equal(second.pid, first.pid)
  assert.equal(manager.list(root).length, 1)

  const stopped = manager.stop(first.targetKey)
  assert.equal(stopped, true)
  assert.equal(manager.list(root).length, 0)
  assert.ok(changeEvents.includes(1))
  assert.ok(changeEvents.includes(0))
})

test('rejects when artifact CLI exits before printing URL', async () => {
  const root = makeWorkspaceWithStubCli(`
    process.stderr.write('Artifact stopped: bad brief\\n')
    process.exit(1)
  `)

  const manager = new ArtifactServerManager()
  managers.push(manager)

  await assert.rejects(
    () =>
      manager.start({
        root,
        mode: 'brief',
        path: 'docs/features/demo/brief.md'
      }),
    /bad brief/
  )
  assert.equal(manager.list(root).length, 0)
})
