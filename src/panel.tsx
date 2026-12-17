import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Card,
  Code,
  Collapsible,
  EmptyState,
  Heading,
  IconButton,
  KeyValue,
  List,
  ListItem,
  on,
  plugin,
  read,
  RelativeTime,
  Row,
  Separator,
  set,
  shell,
  Spinner,
  Stack,
  Tab,
  Tabs,
  Text,
  update,
  type PanelContext
} from 'orca'
import type {
  ActiveArtifactServer,
  CleanupResult,
  FeatureItem,
  Tone,
  WorkspaceSnapshot
} from './protocol.ts'

const snapshotAtom = atom<WorkspaceSnapshot | null>(null)
const loadingAtom = atom<boolean>(true)
const refreshingAtom = atom<boolean>(false)
const errorAtom = atom<string | null>(null)
const activeTabAtom = atom('activeTab', 'features', { persist: 'plugin' })
const cleanupAtom = atom<CleanupResult | null>(null)
const cleanupRunningAtom = atom<boolean>(false)
const startingArtifactAtom = atom<string | null>(null)
const artifactMessageAtom = atom<string | null>(null)

let loadSeq = 0

function formatError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  return String(err)
}

function isTransientWorkerError(err: unknown): boolean {
  const msg = formatError(err).toLowerCase()
  return (
    msg.includes('host did not answer') ||
    msg.includes('activation was cancelled') ||
    msg.includes('timeout') ||
    msg.includes('unavailable')
  )
}

async function requestSnapshotWithRetry(
  input: { watch: boolean; workspaceId?: string | null },
  seq: number
): Promise<WorkspaceSnapshot> {
  try {
    return await plugin.request('joycraft.snapshot', input, { timeoutMs: 8_000 })
  } catch (err) {
    if (seq !== loadSeq || !isTransientWorkerError(err)) throw err
    await new Promise((resolve) => setTimeout(resolve, 300))
    if (seq !== loadSeq) throw err
    return await plugin.request('joycraft.snapshot', input, { timeoutMs: 10_000 })
  }
}

async function loadWorkspace(
  options: { watch?: boolean; workspaceId?: string | null } = {}
): Promise<void> {
  const seq = ++loadSeq
  set(refreshingAtom, true)
  set(errorAtom, null)
  try {
    const reqInput: { watch: boolean; workspaceId?: string | null } = {
      watch: options.watch ?? true
    }
    if (options.workspaceId !== undefined) {
      reqInput.workspaceId = options.workspaceId
    }
    const fast = await requestSnapshotWithRetry(reqInput, seq)
    if (seq !== loadSeq) return
    set(snapshotAtom, fast)
    set(loadingAtom, false)

    if (!fast.enriched && fast.statusKind === 'active' && fast.health.runtimeAvailable) {
      try {
        const enriched = await plugin.request('joycraft.enrich', {
          workspaceId: fast.workspaceId
        })
        if (seq !== loadSeq) return
        set(snapshotAtom, enriched)
      } catch (enrichErr) {
        if (seq !== loadSeq) return
        update(snapshotAtom, (prev) =>
          prev
            ? {
                ...prev,
                enriched: true,
                enrichmentError: formatError(enrichErr)
              }
            : prev
        )
      }
    }
  } catch (err) {
    if (seq !== loadSeq) return
    set(errorAtom, formatError(err))
    set(loadingAtom, false)
  } finally {
    if (seq === loadSeq) {
      set(refreshingAtom, false)
    }
  }
}

async function openFile(filePath: string): Promise<void> {
  const snap = read(snapshotAtom)
  if (!snap?.workspaceId) return
  try {
    await plugin.request('joycraft.openFile', {
      workspaceId: snap.workspaceId,
      path: filePath
    })
  } catch (err) {
    set(errorAtom, `Could not open ${filePath}: ${formatError(err)}`)
  }
}

async function openExternalNow(url: string, label: string): Promise<void> {
  try {
    const res = await shell.openExternal(url)
    if (!res.opened) {
      set(
        artifactMessageAtom,
        `Browser open was ${res.reason ?? 'cancelled'} for ${label}. Copy the URL below to open it manually.`
      )
    } else {
      set(artifactMessageAtom, null)
    }
  } catch (err) {
    set(
      artifactMessageAtom,
      `Could not open browser automatically (${formatError(err)}). Use "Open in browser" or copy the URL below.`
    )
  }
}

async function startArtifact(mode: 'brief' | 'doc', filePath: string, label: string): Promise<void> {
  const snap = read(snapshotAtom)
  if (!snap?.workspaceId) return
  set(startingArtifactAtom, filePath)
  set(artifactMessageAtom, null)
  let started: ActiveArtifactServer | null = null
  try {
    const { server, activeServers } = await plugin.request(
      'joycraft.artifact.start',
      {
        workspaceId: snap.workspaceId,
        mode,
        path: filePath,
        label
      },
      { timeoutMs: 12_000 }
    )
    update(snapshotAtom, (prev) => (prev ? { ...prev, activeServers } : prev))
    started = server
  } catch (err) {
    set(artifactMessageAtom, `Failed to start Joycraft page: ${formatError(err)}`)
  } finally {
    set(startingArtifactAtom, null)
  }
  if (started) {
    void openExternalNow(started.url, started.label)
  }
}

async function stopArtifact(targetKey?: string): Promise<void> {
  try {
    const { activeServers } = await plugin.request('joycraft.artifact.stop', { targetKey })
    update(snapshotAtom, (prev) => (prev ? { ...prev, activeServers } : prev))
    if (activeServers.length === 0) set(artifactMessageAtom, null)
  } catch (err) {
    set(artifactMessageAtom, `Failed to stop Joycraft server: ${formatError(err)}`)
  }
}

async function runCleanup(): Promise<void> {
  const snap = read(snapshotAtom)
  if (!snap?.workspaceId) return
  set(cleanupRunningAtom, true)
  try {
    const result = await plugin.request('joycraft.runCleanup', {
      workspaceId: snap.workspaceId
    })
    set(cleanupAtom, result)
  } catch (err) {
    set(cleanupAtom, {
      status: 'error',
      exitCode: null,
      counts: {},
      findings: [],
      skipped: [],
      error: formatError(err),
      ranAt: Date.now()
    })
  } finally {
    set(cleanupRunningAtom, false)
  }
}

export function setup(ctx: PanelContext): () => void {
  let observedWorkspaceId: string | null | undefined = undefined

  ctx.subscriptions.push(
    on('workspace.changed', (payload) => {
      const nextId = payload.context?.workspaceId ?? null
      if (observedWorkspaceId === undefined) {
        observedWorkspaceId = nextId
        const currentId = read(snapshotAtom)?.workspaceId
        if (currentId === undefined || currentId === nextId) return
      }
      if (nextId === observedWorkspaceId) return
      observedWorkspaceId = nextId
      set(cleanupAtom, null)
      set(artifactMessageAtom, null)
      set(startingArtifactAtom, null)
      void loadWorkspace({ watch: true, workspaceId: nextId })
    }),
    plugin.on('joycraft.updated', (next) => {
      loadSeq += 1
      const prevId = read(snapshotAtom)?.workspaceId
      observedWorkspaceId = next.workspaceId
      set(snapshotAtom, next)
      set(loadingAtom, false)
      set(refreshingAtom, false)
      set(errorAtom, null)
      if (prevId && prevId !== next.workspaceId) {
        set(cleanupAtom, null)
        set(artifactMessageAtom, null)
        set(startingArtifactAtom, null)
      }
    }),
    plugin.on('joycraft.servers', ({ activeServers }) => {
      update(snapshotAtom, (prev) => (prev ? { ...prev, activeServers } : prev))
    })
  )

  void loadWorkspace({ watch: true })

  return () => {
    void plugin.request('joycraft.watch.stop', { reason: 'panel-closed' }).catch(() => {})
  }
}

function workspaceBadgeTone(kind: WorkspaceSnapshot['statusKind']): Tone {
  switch (kind) {
    case 'active':
      return 'success'
    case 'config-error':
      return 'danger'
    case 'remote-unsupported':
      return 'warning'
    default:
      return 'neutral'
  }
}

function formatDecisionSummary(feature: FeatureItem): string {
  const d = feature.decisions
  if (d.total === 0) return 'Decisions: 0'
  const parts: string[] = []
  if (d.open > 0) parts.push(`${d.open} open`)
  if (d.clarified > 0) parts.push(`${d.clarified} clarified`)
  if (d.backlogged > 0) parts.push(`${d.backlogged} backlogged`)
  if (d.assigned > 0) parts.push(`${d.assigned} assigned`)
  if (d.discarded > 0) parts.push(`${d.discarded} discarded`)
  return `Decisions: ${parts.join(', ')}`
}

function formatSpecSummary(feature: FeatureItem): string {
  const s = feature.specCounts
  if (!feature.queuePath) return 'Specs: no queue yet'
  return `Specs: ${s.done} done, ${s.inReview} in-review, ${s.todo} todo (${s.total} total)`
}

function ActiveServersBanner(props: {
  servers: ActiveArtifactServer[]
  notice: string | null
}) {
  if (props.servers.length === 0 && !props.notice) return null
  return (
    <Stack gap="xs">
      {props.notice ? (
        <Callout tone="warning" icon="info" title="Artifact browser notice">
          <Text size="xs">{props.notice}</Text>
        </Callout>
      ) : null}
      {props.servers.map((server) => (
        <Box key={server.targetKey} border="accent" radius="md" padding="sm" background="card">
          <Stack gap="xs">
            <Row justify="between" align="center" gap="xs">
              <Text size="xs" weight="semibold" truncate>
                Artifact server: {server.label}
              </Text>
              <Badge tone="accent">Running</Badge>
            </Row>
            <Code>{server.url}</Code>
            <Row gap="xs" wrap>
              <Button
                size="xs"
                variant="solid"
                tone="accent"
                icon="open-external"
                onPress={() => void openExternalNow(server.url, server.label)}
              >
                Open in browser
              </Button>
              <Button
                size="xs"
                variant="outline"
                tone="danger"
                icon="stop"
                onPress={() => void stopArtifact(server.targetKey)}
              >
                Stop server
              </Button>
            </Row>
          </Stack>
        </Box>
      ))}
    </Stack>
  )
}

function FeatureCard(props: {
  feature: FeatureItem
  runtimeAvailable: boolean
  activeServer: ActiveArtifactServer | null
  startingPath: string | null
}) {
  const { feature, runtimeAvailable, activeServer, startingPath } = props
  const isStarting = feature.briefPath !== null && startingPath === feature.briefPath
  const detailTitle =
    feature.specs.length > 0
      ? `Specs (${feature.specs.length})${feature.errors.length > 0 ? ` · ${feature.errors.length} error(s)` : ''}`
      : feature.errors.length > 0
        ? `Errors (${feature.errors.length})`
        : 'Details'

  return (
    <Card key={feature.slug}>
      <Stack gap="xs">
        <Row justify="between" align="center" gap="xs">
          <Text weight="semibold" truncate>
            {feature.slug}
          </Text>
          <Badge tone={feature.statusTone}>{feature.statusLabel}</Badge>
        </Row>

        <Text size="xs" muted>
          {feature.statusReason}
        </Text>

        <Stack gap="none">
          <Text size="xs" muted>
            {formatDecisionSummary(feature)}
          </Text>
          <Text size="xs" muted>
            {formatSpecSummary(feature)}
          </Text>
          {feature.lastModifiedAt > 0 ? (
            <Text size="xs" muted>
              Updated <RelativeTime at={feature.lastModifiedAt} format="short" muted />
            </Text>
          ) : null}
        </Stack>

        <Row gap="xs" wrap>
          {feature.briefPath ? (
            <Button
              size="xs"
              variant="outline"
              icon="file-text"
              onPress={() => void openFile(feature.briefPath!)}
            >
              Open brief.md
            </Button>
          ) : null}
          {feature.briefPath && runtimeAvailable ? (
            <Button
              size="xs"
              variant="solid"
              tone="accent"
              icon="open-external"
              disabled={isStarting}
              onPress={() =>
                activeServer
                  ? void openExternalNow(activeServer.url, activeServer.label)
                  : void startArtifact('brief', feature.briefPath!, feature.slug)
              }
            >
              {isStarting ? 'Starting...' : activeServer ? 'Open page' : 'Open decisions'}
            </Button>
          ) : null}
          {activeServer ? (
            <Button
              size="xs"
              variant="outline"
              tone="danger"
              icon="stop"
              onPress={() => void stopArtifact(activeServer.targetKey)}
            >
              Stop
            </Button>
          ) : null}
        </Row>

        {feature.specs.length > 0 || feature.errors.length > 0 || feature.questions.length > 0 ? (
          <Collapsible
            title={detailTitle}
            defaultOpen={feature.statusKind === 'error' || feature.statusKind === 'drift'}
          >
            <Stack gap="xs">
              {feature.errors.map((err, idx) => (
                <Callout key={`err-${idx}`} tone="danger" icon="error" title="Problem">
                  <Text size="xs">{err}</Text>
                </Callout>
              ))}

              {feature.specs.length > 0 ? (
                <List label={`Specs for ${feature.slug}`}>
                  {feature.specs.map((spec) => {
                    const deps =
                      spec.dependsOn.length > 0 ? ` · deps: #${spec.dependsOn.join(', #')}` : ''
                    const stateText = spec.drifted
                      ? `DRIFT (queue: ${spec.status}, frontmatter: ${spec.frontmatterStatus ?? 'none'})`
                      : spec.error
                        ? `ERROR (${spec.error})`
                        : spec.status
                    return (
                      <ListItem
                        key={spec.path}
                        icon={spec.drifted || spec.error ? 'warning' : 'file-text'}
                        title={`#${spec.id} ${spec.file}`}
                        description={`${stateText}${deps}`}
                        disabled={!spec.exists}
                        onPress={spec.exists ? () => void openFile(spec.path) : undefined}
                      />
                    )
                  })}
                </List>
              ) : null}

              {feature.questions.length > 0 ? (
                <Stack gap="xs">
                  <Text size="xs" weight="medium">
                    Open review questions ({feature.questions.length})
                  </Text>
                  {feature.questions.map((q) => (
                    <Text key={`${q.specId}-${q.id}`} size="xs" muted>
                      Spec #{q.specId} [{q.class}]: {q.summary}
                    </Text>
                  ))}
                </Stack>
              ) : null}
            </Stack>
          </Collapsible>
        ) : null}
      </Stack>
    </Card>
  )
}

function FeaturesTab(props: {
  snap: WorkspaceSnapshot
  startingPath: string | null
}) {
  const { snap, startingPath } = props
  const serverByPath = new Map<string, ActiveArtifactServer>()
  for (const s of snap.activeServers) {
    if (s.mode === 'brief') serverByPath.set(s.targetPath, s)
  }

  return (
    <Stack gap="sm">
      {snap.enrichmentError ? (
        <Callout tone="warning" icon="warning" title="Runtime enrichment notice">
          <Text size="xs">{snap.enrichmentError}</Text>
        </Callout>
      ) : null}

      {snap.features.length === 0 ? (
        <EmptyState
          icon="file-text"
          title="No active features"
          description={`No feature briefs or spec queues found under ${snap.paths.features}.`}
        />
      ) : (
        <Stack gap="sm">
          {snap.features.map((feature) => (
            <FeatureCard
              key={feature.slug}
              feature={feature}
              runtimeAvailable={snap.health.runtimeAvailable}
              activeServer={feature.briefPath ? serverByPath.get(feature.briefPath) ?? null : null}
              startingPath={startingPath}
            />
          ))}
        </Stack>
      )}

      <Separator />

      <Collapsible
        title={`Archive (${snap.archived.length})`}
        description={`Read-only archived features in ${snap.paths.archive}`}
        defaultOpen={false}
      >
        {snap.archived.length === 0 ? (
          <Text size="xs" muted>
            No archived features in {snap.paths.archive}.
          </Text>
        ) : (
          <Stack gap="xs">
            {snap.archived.map((item) => (
              <Card key={item.slug} title={item.slug}>
                <Stack gap="xs">
                  {item.lastModifiedAt > 0 ? (
                    <Text size="xs" muted>
                      Archived <RelativeTime at={item.lastModifiedAt} format="short" muted />
                    </Text>
                  ) : null}
                  <List label={`Archived files for ${item.slug}`}>
                    {item.briefPath ? (
                      <ListItem
                        key={item.briefPath}
                        icon="file-text"
                        title="brief.md"
                        description={item.briefPath}
                        onPress={() => void openFile(item.briefPath!)}
                      />
                    ) : null}
                    {item.specPaths.map((sp) => (
                      <ListItem
                        key={sp}
                        icon="file"
                        title={sp.split('/').at(-1) ?? sp}
                        description={sp}
                        onPress={() => void openFile(sp)}
                      />
                    ))}
                  </List>
                </Stack>
              </Card>
            ))}
          </Stack>
        )}
      </Collapsible>
    </Stack>
  )
}

function ContextTab(props: { snap: WorkspaceSnapshot }) {
  const { ctx } = { ctx: props.snap.context }
  const existingRows = ctx.rows.filter((r) => r.exists)
  const missingRows = ctx.rows.filter((r) => !r.exists)

  return (
    <Stack gap="sm">
      <Card title="Entry files">
        <List label="Joycraft entry files">
          <ListItem
            key="agents"
            icon={ctx.agentsExists ? 'book' : 'warning'}
            title={ctx.agentsPath}
            description={ctx.agentsExists ? 'Open AGENTS.md' : 'Missing AGENTS.md'}
            disabled={!ctx.agentsExists}
            onPress={ctx.agentsExists ? () => void openFile(ctx.agentsPath) : undefined}
          />
          <ListItem
            key="joycraft-yaml"
            icon={ctx.joycraftYamlExists ? 'settings' : 'info'}
            title={ctx.joycraftYamlPath}
            description={
              ctx.joycraftYamlExists
                ? `Open joycraft.yaml (context: ${ctx.contextDir})`
                : `Optional — using default paths (${ctx.contextDir})`
            }
            disabled={!ctx.joycraftYamlExists}
            onPress={ctx.joycraftYamlExists ? () => void openFile(ctx.joycraftYamlPath) : undefined}
          />
        </List>
      </Card>

      {ctx.missingCount > 0 ? (
        <Callout
          tone="warning"
          icon="warning"
          title={`${ctx.missingCount} broken Context Map ${ctx.missingCount === 1 ? 'link' : 'links'}`}
        >
          <Stack gap="xs">
            {missingRows.map((row) => (
              <Row key={`missing-${row.path}`} justify="between" align="center" gap="xs">
                <Stack gap="none">
                  <Text size="xs" weight="medium">
                    {row.path}
                  </Text>
                  <Text size="xs" muted>
                    {row.readWhen}
                  </Text>
                </Stack>
                <Badge tone="warning">Missing</Badge>
              </Row>
            ))}
          </Stack>
        </Callout>
      ) : null}

      <Card
        title={`Context Map (${ctx.rows.length})`}
        description={
          ctx.hasContextMapHeading
            ? 'Parsed from AGENTS.md ## Context Map'
            : 'No ## Context Map heading found in AGENTS.md'
        }
      >
        {existingRows.length === 0 ? (
          <Text size="xs" muted>
            {ctx.rows.length === 0
              ? 'No mapped documents found in AGENTS.md.'
              : 'All Context Map targets are missing on disk.'}
          </Text>
        ) : (
          <List label="Context Map documents">
            {existingRows.map((row) => (
              <ListItem
                key={row.path}
                icon="file-text"
                title={row.path}
                description={row.readWhen}
                onPress={() => void openFile(row.path)}
              />
            ))}
          </List>
        )}
      </Card>
    </Stack>
  )
}

function HealthTab(props: {
  snap: WorkspaceSnapshot
  cleanup: CleanupResult | null
  cleanupRunning: boolean
}) {
  const { snap, cleanup, cleanupRunning } = props
  const { health } = snap

  const wiringBadge: { label: string; tone: Tone } =
    health.wiringStatus === 'wired'
      ? { label: 'Wired', tone: 'success' }
      : health.wiringStatus === 'unwired'
        ? { label: 'Unwired', tone: 'warning' }
        : health.wiringStatus === 'pending'
          ? { label: 'Checking...', tone: 'neutral' }
          : health.wiringStatus === 'unavailable'
            ? { label: 'Runtime unavailable', tone: 'neutral' }
            : { label: 'Error', tone: 'danger' }

  const updateLabel = health.update.updateAvailable
    ? `Update available (${health.update.cachedLatestVersion})`
    : health.update.cachedLatestVersion
      ? `Up to date (cached ${health.update.cachedLatestVersion})`
      : 'No cached update check'

  return (
    <Stack gap="sm">
      <Card title="AGENTS.md wiring">
        <Stack gap="xs">
          <Row justify="between" align="center">
            <Text size="xs" muted>
              .joycraft/runtime/wiring.mjs
            </Text>
            <Badge tone={wiringBadge.tone}>{wiringBadge.label}</Badge>
          </Row>

          {health.wiringError ? (
            <Callout tone="danger" icon="error" title="Wiring check error">
              <Text size="xs">{health.wiringError}</Text>
            </Callout>
          ) : null}

          {health.wiringFindings.length > 0 ? (
            <List label="Wiring findings">
              {health.wiringFindings.map((f, idx) => (
                <ListItem
                  key={`wf-${idx}`}
                  icon="warning"
                  title={f.path ? `${f.check}: ${f.path}${f.line ? `:${f.line}` : ''}` : f.check}
                  description={f.detail}
                  onPress={f.path ? () => void openFile(f.path!) : undefined}
                />
              ))}
            </List>
          ) : health.wiringStatus === 'wired' ? (
            <Text size="xs" muted>
              No wiring issues found.
            </Text>
          ) : null}

          {health.wiringAdvice.length > 0 ? (
            <Collapsible title={`Advice (${health.wiringAdvice.length})`} defaultOpen={false}>
              <List label="Wiring advice">
                {health.wiringAdvice.map((a, idx) => (
                  <ListItem
                    key={`wa-${idx}`}
                    icon="info"
                    title={a.path ? `${a.check}: ${a.path}` : a.check}
                    description={a.detail}
                    onPress={a.path ? () => void openFile(a.path!) : undefined}
                  />
                ))}
              </List>
            </Collapsible>
          ) : null}
        </Stack>
      </Card>

      <Card title="Version & updates">
        <Stack gap="xs">
          <KeyValue
            label="Joycraft installation"
            items={[
              {
                label: 'Installed',
                value: health.update.installedVersion ?? 'Unknown',
                code: true
              },
              {
                label: 'Update cache',
                value: updateLabel,
                tone: health.update.updateAvailable ? 'warning' : 'neutral'
              },
              {
                label: 'Hosts',
                value: health.update.hosts.length > 0 ? health.update.hosts.join(', ') : 'None'
              },
              ...(health.worktrees
                ? [
                    {
                      label: 'Worktrees',
                      value: `${health.worktrees.owned} owned, ${health.worktrees.prunable} prunable`
                    }
                  ]
                : [])
            ]}
          />
          <Text size="xs" muted>
            Reads .joycraft/installation.json and .joycraft/local/update-check.json read-only
            (never triggers update-check.mjs snooze writes).
          </Text>
        </Stack>
      </Card>

      <Card title="Doc cleanup check">
        <Stack gap="xs">
          <Row justify="between" align="center" gap="xs">
            <Button
              size="sm"
              variant="outline"
              icon="search"
              disabled={cleanupRunning || !health.runtimeAvailable}
              onPress={() => void runCleanup()}
            >
              {cleanupRunning ? 'Running cleanup...' : 'Run doc cleanup check'}
            </Button>
            {cleanup ? (
              <Badge
                tone={
                  cleanup.status === 'ok'
                    ? 'success'
                    : cleanup.status === 'findings'
                      ? 'warning'
                      : 'danger'
                }
              >
                {cleanup.status === 'ok'
                  ? 'Clean'
                  : cleanup.status === 'findings'
                    ? `${cleanup.findings.length} ${cleanup.findings.length === 1 ? 'finding' : 'findings'}`
                    : 'Error'}
              </Badge>
            ) : null}
          </Row>

          {cleanupRunning ? <Spinner label="Running cleanup.mjs" /> : null}

          {cleanup?.error ? (
            <Callout tone="danger" icon="error" title="Cleanup check failed">
              <Text size="xs">{cleanup.error}</Text>
            </Callout>
          ) : null}

          {cleanup && cleanup.status === 'ok' ? (
            <Text size="xs" muted>
              No documentation rot findings reported by cleanup.mjs.
            </Text>
          ) : null}

          {cleanup && cleanup.findings.length > 0 ? (
            <List label="Cleanup findings">
              {cleanup.findings.map((f, idx) => (
                <ListItem
                  key={`cf-${idx}`}
                  icon="warning"
                  title={f.path ? `${f.check}: ${f.path}${f.line ? `:${f.line}` : ''}` : f.check}
                  description={f.detail}
                  onPress={f.path ? () => void openFile(f.path!) : undefined}
                />
              ))}
            </List>
          ) : null}
        </Stack>
      </Card>
    </Stack>
  )
}

export default function JoycraftPanel() {
  const snap = read(snapshotAtom)
  const loading = read(loadingAtom)
  const refreshing = read(refreshingAtom)
  const err = read(errorAtom)
  const tab = read(activeTabAtom)
  const cleanup = read(cleanupAtom)
  const cleanupRunning = read(cleanupRunningAtom)
  const startingPath = read(startingArtifactAtom)
  const artifactNotice = read(artifactMessageAtom)

  return (
    <Stack gap="sm">
      <Row justify="between" align="center" gap="xs">
        <Heading level={2}>Joycraft</Heading>
        <IconButton
          icon="refresh"
          label="Refresh Joycraft status"
          variant="ghost"
          size="sm"
          disabled={refreshing}
          onPress={() => void loadWorkspace({ watch: true })}
        />
      </Row>

      {snap ? (
        <Row gap="xs" align="center" wrap>
          <Badge tone={workspaceBadgeTone(snap.statusKind)}>{snap.statusLabel}</Badge>
        </Row>
      ) : null}

      {snap?.workspaceName ? (
        <Text size="xs" muted truncate>
          {snap.workspaceName}
          {snap.branch ? ` (${snap.branch})` : ''} · {snap.statusDetail}
        </Text>
      ) : null}

      {err ? (
        <Callout tone="danger" icon="error" title="Joycraft error">
          <Text size="xs">{err}</Text>
        </Callout>
      ) : null}

      {loading && !snap ? (
        <Row gap="xs" align="center">
          <Spinner label="Loading Joycraft workspace" />
          <Text size="xs" muted>
            Scanning workspace...
          </Text>
        </Row>
      ) : !snap ? (
        <EmptyState
          icon="layers"
          title="No workspace data"
          description="Click Refresh to inspect the active workspace."
        />
      ) : snap.statusKind === 'no-workspace' ? (
        <EmptyState
          icon="folder"
          title={snap.statusLabel}
          description={snap.statusDetail}
        />
      ) : snap.statusKind === 'not-joycraft' ? (
        <EmptyState
          icon="layers"
          title={snap.statusLabel}
          description={snap.statusDetail}
        />
      ) : snap.statusKind === 'remote-unsupported' ? (
        <Callout tone="warning" icon="globe" title={snap.statusLabel}>
          <Text size="xs">{snap.statusDetail}</Text>
        </Callout>
      ) : snap.statusKind === 'config-error' ? (
        <Callout tone="danger" icon="error" title={snap.statusLabel}>
          <Stack gap="xs">
            <Text size="xs">{snap.configError ?? snap.statusDetail}</Text>
            {snap.configPath && snap.workspaceId ? (
              <Button
                size="xs"
                variant="outline"
                icon="file-text"
                onPress={() => void openFile(snap.configPath!)}
              >
                Open {snap.configPath}
              </Button>
            ) : null}
          </Stack>
        </Callout>
      ) : (
        <Stack gap="sm">
          <ActiveServersBanner servers={snap.activeServers} notice={artifactNotice} />

          <Tabs
            label="Joycraft workspace views"
            value={tab}
            onChange={(next) => set(activeTabAtom, next)}
          >
            <Tab value="features" label={`Features (${snap.features.length})`} icon="layers">
              <FeaturesTab snap={snap} startingPath={startingPath} />
            </Tab>
            <Tab
              value="context"
              label={`Context (${snap.context.rows.length})`}
              icon="book"
            >
              <ContextTab snap={snap} />
            </Tab>
            <Tab value="health" label="Health" icon="activity">
              <HealthTab
                snap={snap}
                cleanup={cleanup}
                cleanupRunning={cleanupRunning}
              />
            </Tab>
          </Tabs>
        </Stack>
      )}
    </Stack>
  )
}
