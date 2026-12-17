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

test('parses localhost URL from stderr and passes --doc flag for doc mode', async () => {
  const root = makeWorkspaceWithStubCli(`
    if (!process.argv.includes('--doc')) {
      process.stderr.write('missing --doc flag\\n')
      process.exit(2)
    }
    process.stderr.write('Serving at http://localhost:41235/view\\n')
    const timer = setInterval(() => {}, 1000)
    process.on('SIGTERM', () => { clearInterval(timer); process.exit(0) })
  `)
  mkdirSync(path.join(root, 'docs/context'), { recursive: true })
  writeFileSync(path.join(root, 'docs/context/project.md'), '# Project\n')

  const manager = new ArtifactServerManager()
  managers.push(manager)

  const started = await manager.start({
    root,
    mode: 'doc',
    path: 'docs/context/project.md',
    label: 'project.md'
  })
  assert.equal(started.url, 'http://localhost:41235/view')
  assert.equal(started.mode, 'doc')
  assert.equal(started.label, 'project.md')
  assert.equal(manager.stop(started.targetKey), true)
  assert.equal(manager.stop(started.targetKey), false)
})

test('rejects on startup timeout, AbortSignal cancellation, invalid paths, and missing CLI', async () => {
  const root = makeWorkspaceWithStubCli(`
    const timer = setInterval(() => {}, 1000)
    process.on('SIGTERM', () => { clearInterval(timer); process.exit(0) })
  `)
  const manager = new ArtifactServerManager()
  managers.push(manager)

  await assert.rejects(
    () =>
      manager.start({
        root,
        mode: 'brief',
        path: 'docs/features/demo/brief.md',
        startupTimeoutMs: 120
      }),
    /Timed out waiting/
  )

  const ac = new AbortController()
  const pending = manager.start({
    root,
    mode: 'brief',
    path: 'docs/features/demo/brief.md',
    signal: ac.signal,
    startupTimeoutMs: 5000
  })
  ac.abort()
  await assert.rejects(() => pending, /cancelled/i)

  await assert.rejects(
    () => manager.start({ root, mode: 'brief', path: '../escape.md' }),
    /Invalid project-relative path/
  )
  await assert.rejects(
    () => manager.start({ root, mode: 'brief', path: 'docs/features/demo/missing.md' }),
    /Target file not found/
  )

  const noCliRoot = mkdtempSync(path.join(tmpdir(), 'joycraft-artifact-nocli-'))
  tempDirs.push(noCliRoot)
  mkdirSync(path.join(noCliRoot, 'docs/features/demo'), { recursive: true })
  writeFileSync(path.join(noCliRoot, 'docs/features/demo/brief.md'), '# Demo\n')
  await assert.rejects(
    () => manager.start({ root: noCliRoot, mode: 'brief', path: 'docs/features/demo/brief.md' }),
    /artifact engine.*not found/i
  )
})

test('stopForWorkspace isolates roots, stopAll(true) force-kills SIGTERM-ignoring children, and unexpected exit clears state', async () => {
  const rootA = makeWorkspaceWithStubCli(`
    process.on('SIGTERM', () => {})
    process.stdout.write('Artifact: http://127.0.0.1:41240\\n')
    setInterval(() => {}, 1000)
  `)
  const rootB = makeWorkspaceWithStubCli(`
    process.stdout.write('Artifact: http://127.0.0.1:41241\\n')
    const t = setInterval(() => {}, 1000)
    process.on('SIGTERM', () => { clearInterval(t); process.exit(0) })
  `)
  const rootCrash = makeWorkspaceWithStubCli(`
    process.stdout.write('Artifact: http://127.0.0.1:41242\\n')
    setTimeout(() => process.exit(0), 60)
  `)

  const manager = new ArtifactServerManager()
  managers.push(manager)

  const srvA = await manager.start({ root: rootA, mode: 'brief', path: 'docs/features/demo/brief.md' })
  await manager.start({ root: rootB, mode: 'brief', path: 'docs/features/demo/brief.md' })
  assert.equal(manager.list().length, 2)
  assert.equal(manager.list(rootA).length, 1)

  assert.equal(manager.stopForWorkspace(rootB), 1)
  assert.equal(manager.list(rootB).length, 0)
  assert.equal(manager.list(rootA).length, 1)

  // Force shutdown (deactivate path) sends SIGKILL immediately
  assert.equal(manager.stopAll(true), 1)
  assert.equal(manager.list().length, 0)
  assert.ok(srvA.pid !== null)

  // Unexpected child exit removes the server from list()
  let notifiedZero: (() => void) | null = null
  const exitedPromise = new Promise<void>((resolve) => {
    notifiedZero = resolve
  })
  const crashManager = new ArtifactServerManager({
    onChange: (servers) => {
      if (servers.length === 0 && notifiedZero) {
        notifiedZero()
        notifiedZero = null
      }
    }
  })
  managers.push(crashManager)
  await crashManager.start({ root: rootCrash, mode: 'brief', path: 'docs/features/demo/brief.md' })
  await exitedPromise
  assert.equal(crashManager.list(rootCrash).length, 0)
})
