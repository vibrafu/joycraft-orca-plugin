import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import type {
  ActiveArtifactServer,
  ArchiveFeatureItem,
  CleanupFinding,
  CleanupResult,
  ContextMapRow,
  ContextOverview,
  DecisionCounts,
  FeatureItem,
  FeatureQuestion,
  FeatureSpecItem,
  FeatureStatusKind,
  HealthOverview,
  JoycraftPaths,
  SpecCounts,
  SpecStatus,
  Tone,
  UpdateInfo,
  WiringFinding,
  WorkspaceSnapshot,
  WorktreeCounts
} from './protocol.ts'

export const DEFAULT_PATHS: JoycraftPaths = {
  features: 'docs/features',
  archive: 'docs/archive',
  context: 'docs/context'
}

const DECISION_STATES = new Set(['open', 'clarified', 'backlogged', 'discarded', 'assigned'])
const SPEC_STATUSES = new Set<SpecStatus>(['todo', 'in-review', 'done'])
const STABLE_SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const WSL_UNC_RE = /^(?:\\\\|\/\/)wsl(?:\$|\.localhost)(?:\\|\/)/i

export type WorkspaceTarget = {
  workspaceId: string | null
  workspaceName: string | null
  workspacePath: string | null
  hostId: string | null
  branch: string | null
}

export function isLocalWorkspace(hostId: string | null, workspacePath: string | null): boolean {
  if (hostId !== null && hostId !== 'local') return false
  if (!workspacePath || workspacePath.trim().length === 0) return false
  if (WSL_UNC_RE.test(workspacePath)) return false
  return true
}

export function normalizePosixRel(raw: string): string | null {
  const trimmed = raw.trim().replaceAll('\\', '/')
  if (!trimmed || trimmed.startsWith('/') || /^[a-zA-Z]:/.test(trimmed)) return null
  const normalized = path.posix.normalize(trimmed).replace(/\/+$/, '')
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
    return null
  }
  return normalized
}

export function resolveInsideRoot(root: string, relPath: string): string | null {
  const normalized = normalizePosixRel(relPath)
  if (!normalized) return null
  const rootAbs = path.resolve(root)
  const full = path.resolve(rootAbs, normalized)
  const rel = path.relative(rootAbs, full)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null
  return full
}

export function emptyDecisionCounts(): DecisionCounts {
  return { open: 0, clarified: 0, backlogged: 0, assigned: 0, discarded: 0, total: 0 }
}

export function emptySpecCounts(): SpecCounts {
  return { done: 0, inReview: 0, todo: 0, total: 0 }
}

export function isSemverNewer(candidate: string | null, installed: string | null): boolean {
  if (!candidate || !installed) return false
  const a = STABLE_SEMVER.exec(candidate)
  const b = STABLE_SEMVER.exec(installed)
  if (!a || !b) return false
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number(a[i]) - Number(b[i])
    if (diff !== 0) return diff > 0
  }
  return false
}

// --- joycraft.yaml parser (mirrors .joycraft/runtime/config.mjs strict subset) ---

function stripYamlComment(text: string): string {
  let quote: '"' | "'" | null = null
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (quote === '"' && ch === '\\') {
      i += 1
      continue
    }
    if (quote === "'" && ch === "'" && text[i + 1] === "'") {
      i += 1
      continue
    }
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") quote = ch
    else if (ch === '#' && (i === 0 || /\s/.test(text[i - 1]))) return text.slice(0, i)
  }
  return text
}

function splitYamlFlow(inner: string, line: number): string[] {
  const items: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]
    if (quote) {
      current += ch
      if (quote === '"' && ch === '\\' && i + 1 < inner.length) {
        current += inner[++i]
        continue
      }
      if (quote === "'" && ch === "'" && inner[i + 1] === "'") {
        current += inner[++i]
        continue
      }
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
      continue
    }
    if (ch === '[' || ch === '{') {
      throw new Error(`joycraft.yaml line ${line}: nested flow collections are not supported`)
    }
    if (ch === ',') {
      items.push(current)
      current = ''
      continue
    }
    current += ch
  }
  if (quote !== null) throw new Error(`joycraft.yaml line ${line}: unterminated quote`)
  items.push(current)
  return items
}

function parseYamlScalar(text: string, line: number): unknown {
  const value = text.trim()
  if (value === '') return null
  if (/^"(?:[^"\\]|\\.)*"$/.test(value)) {
    try {
      return JSON.parse(value)
    } catch {
      throw new Error(`joycraft.yaml line ${line}: invalid double-quoted value`)
    }
  }
  if (/^'(?:[^']|'')*'$/.test(value)) return value.slice(1, -1).replaceAll("''", "'")
  if (/^["']/.test(value)) {
    throw new Error(`joycraft.yaml line ${line}: unterminated quoted value: ${value}`)
  }
  if (/^\[.*\]$/.test(value)) {
    const inner = value.slice(1, -1).trim()
    return inner === '' ? [] : splitYamlFlow(inner, line).map((item) => parseYamlScalar(item, line))
  }
  if (/^[{&*!|>%@`]/.test(value)) {
    throw new Error(`joycraft.yaml line ${line}: unsupported YAML syntax: ${value}`)
  }
  if (value === 'true' || value === 'false') return value === 'true'
  if (value === 'null' || value === '~') return null
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value)
  return value
}

const KNOWN_CONFIG_KEYS: Record<string, string[] | null> = {
  paths: ['features', 'archive', 'context'],
  hooks: ['afterArchive'],
  cleanup: ['impact', 'entryWords'],
  checks: null,
  tests: ['focused', 'gate', 'full', 'gateRuns'],
  review: ['model', 'escalateTo', 'highRiskPaths']
}

export function parseJoycraftYaml(
  text: string
): { ok: true; paths: JoycraftPaths } | { ok: false; error: string } {
  try {
    const lines = text
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((raw, idx) => ({ raw: stripYamlComment(raw).replace(/\s+$/, ''), number: idx + 1 }))
      .filter((entry) => entry.raw.trim() !== '')

    if (lines[0]?.raw.trim() === '---') lines.shift()
    for (const entry of lines) {
      if (entry.raw.trim() === '---' || entry.raw.trim() === '...') {
        throw new Error(`joycraft.yaml line ${entry.number}: only one YAML document is supported`)
      }
      if (entry.raw.includes('\t')) {
        throw new Error(`joycraft.yaml line ${entry.number}: use spaces, not tabs`)
      }
    }

    let pos = 0
    const indentOf = (entry: { raw: string }) => entry.raw.length - entry.raw.trimStart().length

    const parseBlock = (indent: number): unknown => {
      const first = lines[pos]
      return first.raw.trimStart().startsWith('- ') || first.raw.trim() === '-'
        ? parseList(indent)
        : parseMap(indent)
    }

    const parseMap = (indent: number): Record<string, unknown> => {
      const target: Record<string, unknown> = {}
      while (
        pos < lines.length &&
        indentOf(lines[pos]) === indent &&
        !lines[pos].raw.trimStart().startsWith('-')
      ) {
        const { raw, number } = lines[pos]
        const match = /^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/.exec(raw.trim())
        if (!match) throw new Error(`joycraft.yaml line ${number}: expected "key: value"`)
        const [, key, rest] = match
        if (Object.hasOwn(target, key)) {
          throw new Error(`joycraft.yaml line ${number}: duplicate key ${key}`)
        }
        pos += 1
        if (rest !== undefined && rest.trim() !== '') {
          target[key] = parseYamlScalar(rest, number)
        } else if (pos < lines.length && indentOf(lines[pos]) > indent) {
          target[key] = parseBlock(indentOf(lines[pos]))
        } else if (
          pos < lines.length &&
          indentOf(lines[pos]) === indent &&
          /^-(\s|$)/.test(lines[pos].raw.trimStart())
        ) {
          target[key] = parseList(indent)
        } else {
          target[key] = null
        }
      }
      if (pos < lines.length && indentOf(lines[pos]) > indent) {
        throw new Error(`joycraft.yaml line ${lines[pos].number}: unexpected indentation`)
      }
      return target
    }

    const parseList = (indent: number): unknown[] => {
      const items: unknown[] = []
      while (
        pos < lines.length &&
        indentOf(lines[pos]) === indent &&
        /^-(\s|$)/.test(lines[pos].raw.trimStart())
      ) {
        const { raw, number } = lines[pos]
        const rest = raw.trimStart().slice(1)
        if (rest.trim() === '') {
          pos += 1
          if (pos >= lines.length || indentOf(lines[pos]) <= indent) {
            throw new Error(`joycraft.yaml line ${number}: empty list item`)
          }
          items.push(parseBlock(indentOf(lines[pos])))
        } else if (/^\s+[A-Za-z0-9_.-]+:(\s|$)/.test(rest)) {
          const itemIndent = indent + 1 + (rest.length - rest.trimStart().length)
          lines[pos] = { raw: `${' '.repeat(itemIndent)}${rest.trimStart()}`, number }
          items.push(parseMap(itemIndent))
        } else {
          items.push(parseYamlScalar(rest, number))
          pos += 1
        }
      }
      return items
    }

    if (lines.length === 0) return { ok: true, paths: { ...DEFAULT_PATHS } }
    if (indentOf(lines[0]) !== 0) {
      throw new Error(`joycraft.yaml line ${lines[0].number}: the first key must not be indented`)
    }
    const parsed = parseBlock(0)
    if (pos !== lines.length) {
      throw new Error(`joycraft.yaml line ${lines[pos].number}: unexpected content`)
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('joycraft.yaml must be a YAML mapping at the top level')
    }
    const rootObj = parsed as Record<string, unknown>
    for (const key of Object.keys(rootObj)) {
      if (!Object.hasOwn(KNOWN_CONFIG_KEYS, key)) {
        throw new Error(`joycraft.yaml: unknown setting "${key}"`)
      }
    }

    const paths: JoycraftPaths = { ...DEFAULT_PATHS }
    if (rootObj.paths !== undefined && rootObj.paths !== null) {
      if (typeof rootObj.paths !== 'object' || Array.isArray(rootObj.paths)) {
        throw new Error('joycraft.yaml: "paths" must be a mapping')
      }
      const rawPaths = rootObj.paths as Record<string, unknown>
      for (const [k, v] of Object.entries(rawPaths)) {
        if (!KNOWN_CONFIG_KEYS.paths?.includes(k)) {
          throw new Error(`joycraft.yaml: unknown paths setting "paths.${k}"`)
        }
        if (v === null || v === undefined) continue
        if (typeof v !== 'string') {
          throw new Error(`joycraft.yaml: paths.${k} must be a relative path string`)
        }
        const normalized = normalizePosixRel(v)
        if (!normalized) {
          throw new Error(`joycraft.yaml: paths.${k} must be a safe project-relative path`)
        }
        paths[k as keyof JoycraftPaths] = normalized
      }
    }
    return { ok: true, paths }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

// --- brief.md decisions parser (mirrors identity.mjs + decisions.mjs) ---

export function parseBriefDecisions(
  text: string,
  briefPath: string
): { ok: true; counts: DecisionCounts } | { ok: false; error: string } {
  const clean = text.replace(/^\uFEFF/, '')
  if (/^---(?:\r?\n|$)/.test(clean)) {
    const fm = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(clean)
    if (!fm) {
      return { ok: false, error: `Unclosed YAML frontmatter in ${briefPath}` }
    }
    const body = fm[1]
    const markers = [...body.matchAll(/^decisions\s*:/gm)]
    if (markers.length === 0) {
      return { ok: true, counts: emptyDecisionCounts() }
    }
    if (markers.length > 1) {
      return { ok: false, error: `Duplicate decisions: declaration in ${briefPath}` }
    }
    const marker = markers[0]
    let start = (marker.index ?? 0) + marker[0].length
    while (start < body.length && (body[start] === ' ' || body[start] === '\t')) start += 1
    if (body[start] !== '[') {
      return {
        ok: false,
        error: `decisions: must be a JSON flow array starting with "[" in ${briefPath}`
      }
    }
    let depth = 0
    let quoted = false
    let escaped = false
    let end = -1
    for (let i = start; i < body.length; i += 1) {
      const ch = body[i]
      if (quoted) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') quoted = false
      } else if (ch === '"') {
        quoted = true
      } else if (ch === '[') {
        depth += 1
      } else if (ch === ']') {
        depth -= 1
        if (depth === 0) {
          end = i + 1
          break
        }
      }
    }
    if (end < 0 || !/^[ \t]*(?:\r?\n|$)/.test(body.slice(end))) {
      return { ok: false, error: `Malformed decisions JSON array in ${briefPath}` }
    }
    let records: unknown
    try {
      records = JSON.parse(body.slice(start, end))
    } catch {
      return { ok: false, error: `Malformed decisions JSON in ${briefPath}` }
    }
    if (!Array.isArray(records)) {
      return { ok: false, error: `decisions: must be a JSON array in ${briefPath}` }
    }
    const counts = emptyDecisionCounts()
    const seenIds = new Set<string>()
    for (const item of records) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return { ok: false, error: `Invalid decision entry in ${briefPath}` }
      }
      const rec = item as Record<string, unknown>
      if (typeof rec.id !== 'string' || rec.id.trim().length === 0 || seenIds.has(rec.id)) {
        return { ok: false, error: `Invalid or duplicate decision ID in ${briefPath}` }
      }
      if (typeof rec.status !== 'string' || !DECISION_STATES.has(rec.status)) {
        return {
          ok: false,
          error: `Invalid decision status "${String(rec.status)}" for ${rec.id} in ${briefPath}`
        }
      }
      seenIds.add(rec.id)
      counts[rec.status as keyof Omit<DecisionCounts, 'total'>] += 1
      counts.total += 1
    }
    return { ok: true, counts }
  }
  return { ok: true, counts: emptyDecisionCounts() }
}

// --- spec frontmatter & queue parser ---

export function parseSpecFrontmatterStatus(
  text: string
): { status: SpecStatus | null; error: string | null } {
  const fm = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
  if (!fm) return { status: null, error: 'Spec needs YAML frontmatter' }
  const declarations = [...fm[1].matchAll(/^status\s*:/gm)]
  const entries = [
    ...fm[1].matchAll(
      /^status:[ \t]*(?:([a-z-]+)|'([a-z-]+)'|"([a-z-]+)")([ \t]*(?:#[^\r\n]*)?)\r?$/gm
    )
  ]
  if (declarations.length !== 1 || entries.length !== 1) {
    return { status: null, error: 'Spec needs one plain top-level status' }
  }
  const value = (entries[0][1] ?? entries[0][2] ?? entries[0][3]) as SpecStatus
  if (!SPEC_STATUSES.has(value)) {
    return { status: null, error: `Invalid spec frontmatter status: ${value}` }
  }
  return { status: value, error: null }
}

type RawQueue = {
  schemaVersion: number
  feature: string
  specs: Array<{
    id: number
    file: string
    status: SpecStatus
    depends_on: number[]
  }>
}

export function parseSpecQueue(
  text: string,
  queuePath: string
): { ok: true; queue: RawQueue } | { ok: false; error: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, error: `Invalid JSON in ${queuePath}` }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: `Queue must be a JSON object in ${queuePath}` }
  }
  const obj = parsed as Record<string, unknown>
  if (obj.schemaVersion !== 1) {
    return { ok: false, error: `Unsupported queue schemaVersion in ${queuePath}` }
  }
  if (typeof obj.feature !== 'string' || obj.feature.trim().length === 0) {
    return { ok: false, error: `Queue missing feature name in ${queuePath}` }
  }
  if (!Array.isArray(obj.specs)) {
    return { ok: false, error: `Queue missing specs array in ${queuePath}` }
  }
  const seenIds = new Set<number>()
  const specs: RawQueue['specs'] = []
  for (const item of obj.specs) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: `Invalid spec item in ${queuePath}` }
    }
    const spec = item as Record<string, unknown>
    if (typeof spec.id !== 'number' || !Number.isInteger(spec.id) || seenIds.has(spec.id)) {
      return { ok: false, error: `Invalid or duplicate spec id in ${queuePath}` }
    }
    if (typeof spec.file !== 'string' || !normalizePosixRel(spec.file)) {
      return { ok: false, error: `Invalid spec file path for spec ${spec.id} in ${queuePath}` }
    }
    if (typeof spec.status !== 'string' || !SPEC_STATUSES.has(spec.status as SpecStatus)) {
      return {
        ok: false,
        error: `Invalid spec status "${String(spec.status)}" for spec ${spec.id} in ${queuePath}`
      }
    }
    const dependsOn = Array.isArray(spec.depends_on)
      ? spec.depends_on.filter((d): d is number => typeof d === 'number' && Number.isInteger(d))
      : []
    seenIds.add(spec.id)
    specs.push({
      id: spec.id,
      file: normalizePosixRel(spec.file)!,
      status: spec.status as SpecStatus,
      depends_on: dependsOn
    })
  }
  return { ok: true, queue: { schemaVersion: 1, feature: obj.feature, specs } }
}

// --- Strict per-feature status precedence ---

export function computeFeatureStatus(input: {
  errors: string[]
  driftCount: number
  decisions: DecisionCounts
  specCounts: SpecCounts
  hasQueue: boolean
}): {
  statusKind: FeatureStatusKind
  statusLabel: string
  statusTone: Tone
  statusReason: string
  readyToArchive: boolean
} {
  const { errors, driftCount, decisions, specCounts, hasQueue } = input
  if (errors.length > 0) {
    return {
      statusKind: 'error',
      statusLabel: 'Error',
      statusTone: 'danger',
      statusReason: errors[0],
      readyToArchive: false
    }
  }
  if (driftCount > 0) {
    return {
      statusKind: 'drift',
      statusLabel: `Drift (${driftCount} ${driftCount === 1 ? 'spec' : 'specs'})`,
      statusTone: 'warning',
      statusReason: `Queue status disagrees with spec frontmatter on ${driftCount} ${driftCount === 1 ? 'spec' : 'specs'}.`,
      readyToArchive: false
    }
  }
  if (decisions.open > 0) {
    return {
      statusKind: 'blocked',
      statusLabel: `Blocked (${decisions.open} open)`,
      statusTone: 'warning',
      statusReason: `${decisions.open} open ${decisions.open === 1 ? 'decision' : 'decisions'} blocking work.`,
      readyToArchive: false
    }
  }
  if (specCounts.inReview > 0) {
    return {
      statusKind: 'in-review',
      statusLabel: `In review (${specCounts.inReview})`,
      statusTone: 'accent',
      statusReason: `${specCounts.inReview} ${specCounts.inReview === 1 ? 'spec' : 'specs'} in review (${specCounts.done}/${specCounts.total} done).`,
      readyToArchive: false
    }
  }
  if (hasQueue && specCounts.total > 0 && specCounts.done < specCounts.total) {
    return {
      statusKind: 'in-progress',
      statusLabel: `In progress (${specCounts.done}/${specCounts.total})`,
      statusTone: 'accent',
      statusReason: `${specCounts.done} of ${specCounts.total} specs done, ${specCounts.todo} todo.`,
      readyToArchive: false
    }
  }
  if (hasQueue && specCounts.total > 0 && specCounts.done === specCounts.total) {
    return {
      statusKind: 'ready-to-archive',
      statusLabel: 'Ready to archive',
      statusTone: 'success',
      statusReason: `All ${specCounts.total} ${specCounts.total === 1 ? 'spec' : 'specs'} done, 0 open decisions.`,
      readyToArchive: true
    }
  }
  return {
    statusKind: 'brief-only',
    statusLabel: 'Brief only',
    statusTone: 'neutral',
    statusReason: 'Valid brief.md, no spec queue yet.',
    readyToArchive: false
  }
}

// --- AGENTS.md Context Map parser (mirrors .joycraft/runtime/wiring.mjs) ---

function proseLines(text: string): string[] {
  let fence: string | null = null
  return text.split(/\r?\n/).map((line) => {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (!fence) {
      if (!marker || (marker[0] === '`' && line.trimStart().slice(marker.length).includes('`'))) {
        return line
      }
      fence = marker
    } else if (
      marker &&
      marker[0] === fence[0] &&
      marker.length >= fence.length &&
      /^\s*[`~]+\s*$/.test(line)
    ) {
      fence = null
    }
    return ''
  })
}

function splitMarkdownTableRow(line: string): string[] {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1)
  const cells: string[] = []
  let current = ''
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|'
      i += 1
      continue
    }
    if (trimmed[i] === '|') {
      cells.push(current.trim())
      current = ''
      continue
    }
    current += trimmed[i]
  }
  cells.push(current.trim())
  return cells
}

function extractTargetsFromCell(cell: string, definitions: Map<string, string>): string[] {
  const raw: string[] = [
    ...[...cell.matchAll(/\[[^\]]*\]\((?:<([^>]+)>|([^)\s]+))[^)]*\)/g)].map(
      (m) => m[1] ?? m[2]
    ),
    ...[...cell.matchAll(/\[([^\]]*)\]\[([^\]]*)\]/g)]
      .map((m) => definitions.get((m[2] || m[1]).trim().toLowerCase()))
      .filter((v): v is string => Boolean(v)),
    ...[...cell.matchAll(/`([^`\s]+)`/g)]
      .map((m) => m[1])
      .filter((v) => v.includes('/') || /\.[a-z0-9]+$/i.test(v))
  ]
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    const clean = item.split('#')[0]
    if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith('//')) continue
    const stripped = clean.replace(/^\/+/, '')
    const normalized = normalizePosixRel(stripped)
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized)
      out.push(normalized)
    }
  }
  return out
}

export function parseContextMap(
  agentsText: string,
  root: string
): { hasContextMapHeading: boolean; rows: ContextMapRow[] } {
  const lines = proseLines(agentsText)
  const definitions = new Map<string, string>()
  for (const line of lines) {
    const match = /^ {0,3}\[([^\]]+)\]:\s+(?:<([^>]+)>|(\S+))/.exec(line)
    const label = match?.[1].trim().toLowerCase()
    if (label && !definitions.has(label)) {
      definitions.set(label, match[2] ?? match[3])
    }
  }

  const start = lines.findIndex((line) => /^ {0,3}#{1,6}\s+context map\b/i.test(line))
  if (start === -1) return { hasContextMapHeading: false, rows: [] }
  const level = (/^ {0,3}(#+)/.exec(lines[start])?.[1].length) ?? 2
  const end = lines.findIndex(
    (line, index) => index > start && ((/^ {0,3}(#+)\s/.exec(line)?.[1].length) ?? 7) <= level
  )
  const section = lines.slice(start + 1, end === -1 ? undefined : end)

  const rows: ContextMapRow[] = []
  let inTable = false
  let sawSeparator = false

  for (const line of section) {
    if (!line.includes('|')) {
      inTable = false
      sawSeparator = false
      continue
    }
    const cells = splitMarkdownTableRow(line)
    if (cells.length < 2) continue
    if (!inTable) {
      inTable = true
      sawSeparator = false
      continue
    }
    if (!sawSeparator && cells.every((c) => /^:?-{2,}:?$/.test(c.replace(/\s+/g, '')))) {
      sawSeparator = true
      continue
    }
    if (!sawSeparator) continue
    const readWhen = cells[0].trim()
    const targetCell = cells.slice(1).join(' | ')
    const targets = extractTargetsFromCell(targetCell, definitions)
    for (const target of targets) {
      const full = resolveInsideRoot(root, target)
      rows.push({
        readWhen: readWhen || target,
        path: target,
        exists: full !== null && existsSync(full)
      })
    }
  }

  return { hasContextMapHeading: true, rows }
}

// --- Filesystem helpers ---

async function latestMtimeMs(dirPath: string, depth = 0): Promise<number> {
  let latest = 0
  try {
    const info = await stat(dirPath)
    latest = info.mtimeMs
    if (!info.isDirectory() || depth > 4) return latest
    const entries = await readdir(dirPath, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.joycraft-spec-queue.json') continue
      const child = path.join(dirPath, entry.name)
      if (entry.isDirectory()) {
        const sub = await latestMtimeMs(child, depth + 1)
        if (sub > latest) latest = sub
      } else {
        try {
          const st = await stat(child)
          if (st.mtimeMs > latest) latest = st.mtimeMs
        } catch {
          // ignore transient file races
        }
      }
    }
  } catch {
    return latest
  }
  return latest
}

async function readTextIfExists(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf8')
  } catch {
    return null
  }
}

export async function readUpdateInfo(root: string): Promise<UpdateInfo> {
  const installRaw = await readTextIfExists(path.join(root, '.joycraft', 'installation.json'))
  let installedVersion: string | null = null
  let hosts: string[] = []
  if (installRaw) {
    try {
      const parsed = JSON.parse(installRaw) as Record<string, unknown>
      if (typeof parsed.joycraft === 'string') installedVersion = parsed.joycraft
      if (Array.isArray(parsed.hosts)) {
        hosts = parsed.hosts.filter((h): h is string => typeof h === 'string')
      } else if (typeof parsed.harness === 'string') {
        hosts = [parsed.harness]
      }
    } catch {
      // malformed installation.json handled gracefully
    }
  }

  const cacheRaw = await readTextIfExists(
    path.join(root, '.joycraft', 'local', 'update-check.json')
  )
  let cachedLatestVersion: string | null = null
  let cachedSummary: string | null = null
  let cachedFetchedAt: number | null = null
  if (cacheRaw) {
    try {
      const parsed = JSON.parse(cacheRaw) as Record<string, unknown>
      if (typeof parsed.version === 'string') cachedLatestVersion = parsed.version
      if (typeof parsed.summary === 'string' && parsed.summary.trim().length > 0) {
        cachedSummary = parsed.summary
      }
      if (typeof parsed.fetchedAt === 'number') cachedFetchedAt = parsed.fetchedAt
    } catch {
      // ignore malformed cache
    }
  }

  return {
    installedVersion,
    cachedLatestVersion,
    updateAvailable: isSemverNewer(cachedLatestVersion, installedVersion),
    cachedSummary,
    cachedFetchedAt,
    hosts
  }
}

async function scanActiveFeatures(root: string, featuresRel: string): Promise<FeatureItem[]> {
  const featuresDir = resolveInsideRoot(root, featuresRel)
  if (!featuresDir || !existsSync(featuresDir)) return []
  const entries = await readdir(featuresDir, { withFileTypes: true })
  const items: FeatureItem[] = []

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const slug = entry.name
    const folderRel = `${featuresRel}/${slug}`
    const folderAbs = path.join(featuresDir, slug)
    const briefRel = `${folderRel}/brief.md`
    const briefAbs = path.join(folderAbs, 'brief.md')
    const queueRel = `${folderRel}/specs/.joycraft-spec-queue.json`
    const queueAbs = path.join(folderAbs, 'specs', '.joycraft-spec-queue.json')

    const hasBrief = existsSync(briefAbs)
    const hasQueue = existsSync(queueAbs)
    if (!hasBrief && !hasQueue) continue

    const errors: string[] = []
    let decisions = emptyDecisionCounts()

    if (hasBrief) {
      const briefText = await readTextIfExists(briefAbs)
      if (briefText === null) {
        errors.push(`Could not read ${briefRel}`)
      } else {
        const parsedBrief = parseBriefDecisions(briefText, briefRel)
        if (parsedBrief.ok) decisions = parsedBrief.counts
        else errors.push(parsedBrief.error)
      }
    }

    const specs: FeatureSpecItem[] = []
    const specCounts = emptySpecCounts()
    let driftCount = 0

    if (hasQueue) {
      const queueText = await readTextIfExists(queueAbs)
      if (queueText === null) {
        errors.push(`Could not read ${queueRel}`)
      } else {
        const parsedQueue = parseSpecQueue(queueText, queueRel)
        if (!parsedQueue.ok) {
          errors.push(parsedQueue.error)
        } else {
          for (const qSpec of parsedQueue.queue.specs) {
            const specRel = `${folderRel}/specs/${qSpec.file}`
            const specAbs = resolveInsideRoot(root, specRel)
            const specExists = specAbs !== null && existsSync(specAbs)
            let frontmatterStatus: string | null = null
            let specError: string | null = null
            let drifted = false
            let driftReason: string | null = null

            if (!specExists || !specAbs) {
              specError = `Missing spec file ${specRel}`
              errors.push(specError)
            } else {
              const specText = await readTextIfExists(specAbs)
              if (specText === null) {
                specError = `Could not read ${specRel}`
                errors.push(specError)
              } else {
                const parsedFm = parseSpecFrontmatterStatus(specText)
                if (parsedFm.error) {
                  specError = `${specRel}: ${parsedFm.error}`
                  errors.push(specError)
                } else {
                  frontmatterStatus = parsedFm.status
                  if (frontmatterStatus !== qSpec.status) {
                    drifted = true
                    driftCount += 1
                    driftReason = `Queue is "${qSpec.status}" but frontmatter is "${frontmatterStatus}".`
                  }
                }
              }
            }

            specCounts.total += 1
            if (qSpec.status === 'done') specCounts.done += 1
            else if (qSpec.status === 'in-review') specCounts.inReview += 1
            else specCounts.todo += 1

            specs.push({
              id: qSpec.id,
              file: qSpec.file,
              path: specRel,
              status: qSpec.status,
              frontmatterStatus,
              drifted,
              driftReason,
              dependsOn: qSpec.depends_on,
              exists: specExists,
              error: specError
            })
          }
        }
      }
    }

    const lastModifiedAt = await latestMtimeMs(folderAbs)
    const computed = computeFeatureStatus({
      errors,
      driftCount,
      decisions,
      specCounts,
      hasQueue
    })

    items.push({
      slug,
      folder: folderRel,
      briefPath: hasBrief ? briefRel : null,
      queuePath: hasQueue ? queueRel : null,
      statusKind: computed.statusKind,
      statusLabel: computed.statusLabel,
      statusTone: computed.statusTone,
      statusReason: computed.statusReason,
      decisions,
      specs,
      specCounts,
      driftCount,
      errors,
      questions: [],
      nextCommand: null,
      readyToArchive: computed.readyToArchive,
      lastModifiedAt
    })
  }

  items.sort((a, b) => b.lastModifiedAt - a.lastModifiedAt || a.slug.localeCompare(b.slug))
  return items
}

async function scanArchiveFeatures(
  root: string,
  archiveRel: string
): Promise<ArchiveFeatureItem[]> {
  const archiveDir = resolveInsideRoot(root, archiveRel)
  if (!archiveDir || !existsSync(archiveDir)) return []
  const entries = await readdir(archiveDir, { withFileTypes: true })
  const items: ArchiveFeatureItem[] = []

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'working') continue
    const slug = entry.name
    const folderRel = `${archiveRel}/${slug}`
    const folderAbs = path.join(archiveDir, slug)
    const briefRel = `${folderRel}/brief.md`
    const hasBrief = existsSync(path.join(folderAbs, 'brief.md'))

    const specPaths: string[] = []
    const specsAbs = path.join(folderAbs, 'specs')
    if (existsSync(specsAbs)) {
      try {
        const specEntries = await readdir(specsAbs, { withFileTypes: true })
        for (const specEntry of specEntries) {
          if (specEntry.isFile() && specEntry.name.endsWith('.md')) {
            specPaths.push(`${folderRel}/specs/${specEntry.name}`)
          }
        }
        specPaths.sort()
      } catch {
        // ignore unreadable specs subdir
      }
    }

    if (!hasBrief && specPaths.length === 0) continue
    const lastModifiedAt = await latestMtimeMs(folderAbs)
    items.push({
      slug,
      folder: folderRel,
      briefPath: hasBrief ? briefRel : null,
      specPaths,
      lastModifiedAt
    })
  }

  items.sort((a, b) => b.lastModifiedAt - a.lastModifiedAt || a.slug.localeCompare(b.slug))
  return items
}

function emptyContextOverview(paths: JoycraftPaths): ContextOverview {
  return {
    agentsPath: 'AGENTS.md',
    agentsExists: false,
    joycraftYamlPath: 'joycraft.yaml',
    joycraftYamlExists: false,
    contextDir: paths.context,
    hasContextMapHeading: false,
    rows: [],
    missingCount: 0
  }
}

function emptyHealthOverview(): HealthOverview {
  return {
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

export async function scanWorkspaceFast(
  target: WorkspaceTarget,
  activeServers: ActiveArtifactServer[] = []
): Promise<WorkspaceSnapshot> {
  const now = Date.now()
  if (!target.workspaceId && !target.workspacePath) {
    return {
      workspaceId: null,
      workspaceName: null,
      workspacePath: null,
      hostId: null,
      branch: null,
      statusKind: 'no-workspace',
      statusLabel: 'No active workspace',
      statusDetail: 'Focus a local workspace in Orca to inspect Joycraft features.',
      configError: null,
      configPath: null,
      paths: { ...DEFAULT_PATHS },
      features: [],
      archived: [],
      context: emptyContextOverview(DEFAULT_PATHS),
      health: emptyHealthOverview(),
      activeServers,
      enriched: true,
      enrichmentError: null,
      scannedAt: now
    }
  }

  if (!isLocalWorkspace(target.hostId, target.workspacePath)) {
    return {
      workspaceId: target.workspaceId,
      workspaceName: target.workspaceName,
      workspacePath: target.workspacePath,
      hostId: target.hostId,
      branch: target.branch,
      statusKind: 'remote-unsupported',
      statusLabel: 'Remote workspace not supported',
      statusDetail: `Host "${target.hostId ?? 'remote'}" is not a local desktop workspace. Direct Joycraft file reads and local runtime checks require a local workspace.`,
      configError: null,
      configPath: null,
      paths: { ...DEFAULT_PATHS },
      features: [],
      archived: [],
      context: emptyContextOverview(DEFAULT_PATHS),
      health: emptyHealthOverview(),
      activeServers,
      enriched: true,
      enrichmentError: null,
      scannedAt: now
    }
  }

  const root = path.resolve(target.workspacePath!)
  const joycraftDir = path.join(root, '.joycraft')
  if (!existsSync(joycraftDir)) {
    return {
      workspaceId: target.workspaceId,
      workspaceName: target.workspaceName,
      workspacePath: root,
      hostId: target.hostId,
      branch: target.branch,
      statusKind: 'not-joycraft',
      statusLabel: 'Not a Joycraft workspace',
      statusDetail: 'No .joycraft/ folder found in this workspace.',
      configError: null,
      configPath: null,
      paths: { ...DEFAULT_PATHS },
      features: [],
      archived: [],
      context: emptyContextOverview(DEFAULT_PATHS),
      health: emptyHealthOverview(),
      activeServers,
      enriched: true,
      enrichmentError: null,
      scannedAt: now
    }
  }

  const runtimeAvailable = existsSync(path.join(root, '.joycraft', 'runtime', 'status.mjs'))
  const update = await readUpdateInfo(root)
  const joycraftYamlAbs = path.join(root, 'joycraft.yaml')
  const joycraftYamlExists = existsSync(joycraftYamlAbs)
  let paths: JoycraftPaths = { ...DEFAULT_PATHS }

  if (joycraftYamlExists) {
    const yamlText = await readTextIfExists(joycraftYamlAbs)
    if (yamlText === null) {
      return {
        workspaceId: target.workspaceId,
        workspaceName: target.workspaceName,
        workspacePath: root,
        hostId: target.hostId,
        branch: target.branch,
        statusKind: 'config-error',
        statusLabel: 'Config error',
        statusDetail: 'Could not read joycraft.yaml.',
        configError: 'Could not read joycraft.yaml.',
        configPath: 'joycraft.yaml',
        paths,
        features: [],
        archived: [],
        context: {
          ...emptyContextOverview(paths),
          joycraftYamlExists: true,
          agentsExists: existsSync(path.join(root, 'AGENTS.md'))
        },
        health: {
          wiringStatus: runtimeAvailable ? 'pending' : 'unavailable',
          wiringFindings: [],
          wiringAdvice: [],
          wiringError: null,
          update,
          runtimeAvailable,
          worktrees: null
        },
        activeServers,
        enriched: false,
        enrichmentError: null,
        scannedAt: now
      }
    }
    const parsed = parseJoycraftYaml(yamlText)
    if (!parsed.ok) {
      return {
        workspaceId: target.workspaceId,
        workspaceName: target.workspaceName,
        workspacePath: root,
        hostId: target.hostId,
        branch: target.branch,
        statusKind: 'config-error',
        statusLabel: 'Config error',
        statusDetail: parsed.error,
        configError: parsed.error,
        configPath: 'joycraft.yaml',
        paths,
        features: [],
        archived: [],
        context: {
          ...emptyContextOverview(paths),
          joycraftYamlExists: true,
          agentsExists: existsSync(path.join(root, 'AGENTS.md'))
        },
        health: {
          wiringStatus: runtimeAvailable ? 'pending' : 'unavailable',
          wiringFindings: [],
          wiringAdvice: [],
          wiringError: null,
          update,
          runtimeAvailable,
          worktrees: null
        },
        activeServers,
        enriched: false,
        enrichmentError: null,
        scannedAt: now
      }
    }
    paths = parsed.paths
  }

  const [features, archived, agentsText] = await Promise.all([
    scanActiveFeatures(root, paths.features),
    scanArchiveFeatures(root, paths.archive),
    readTextIfExists(path.join(root, 'AGENTS.md'))
  ])

  const agentsExists = agentsText !== null
  const parsedMap = agentsExists ? parseContextMap(agentsText, root) : { hasContextMapHeading: false, rows: [] }
  const missingCount = parsedMap.rows.filter((r) => !r.exists).length

  const activeCount = features.length
  const statusDetail =
    activeCount === 0
      ? `0 active features in ${paths.features}.`
      : `${activeCount} active ${activeCount === 1 ? 'feature' : 'features'} in ${paths.features}.`

  return {
    workspaceId: target.workspaceId,
    workspaceName: target.workspaceName,
    workspacePath: root,
    hostId: target.hostId,
    branch: target.branch,
    statusKind: 'active',
    statusLabel: 'Active Joycraft workspace',
    statusDetail,
    configError: null,
    configPath: joycraftYamlExists ? 'joycraft.yaml' : null,
    paths,
    features,
    archived,
    context: {
      agentsPath: 'AGENTS.md',
      agentsExists,
      joycraftYamlPath: 'joycraft.yaml',
      joycraftYamlExists,
      contextDir: paths.context,
      hasContextMapHeading: parsedMap.hasContextMapHeading,
      rows: parsedMap.rows,
      missingCount
    },
    health: {
      wiringStatus: runtimeAvailable ? 'pending' : 'unavailable',
      wiringFindings: [],
      wiringAdvice: [],
      wiringError: null,
      update,
      runtimeAvailable,
      worktrees: null
    },
    activeServers,
    enriched: !runtimeAvailable,
    enrichmentError: null,
    scannedAt: now
  }
}

// --- Async Joycraft runtime CLI wrappers ---

type CliRunResult = {
  exitCode: number | null
  stdout: string
  stderr: string
  spawnError: string | null
}

function resolveNodeExecutable(): string {
  // Prefer `node` on PATH so Joycraft runtime runs under standard Node ESM even if the worker
  // host runs inside Electron; fall back to process.execPath when not Electron.
  return 'node'
}

export function runNodeScript(
  root: string,
  scriptRel: string,
  args: string[],
  options: { signal?: AbortSignal; timeoutMs?: number } = {}
): Promise<CliRunResult> {
  const scriptAbs = resolveInsideRoot(root, scriptRel)
  if (!scriptAbs || !existsSync(scriptAbs)) {
    return Promise.resolve({
      exitCode: null,
      stdout: '',
      stderr: '',
      spawnError: `Runtime script not found: ${scriptRel}`
    })
  }
  const timeout = options.timeoutMs ?? 15_000
  const nodeBin = resolveNodeExecutable()

  const invoke = (bin: string): Promise<CliRunResult> =>
    new Promise((resolvePromise) => {
      execFile(
        bin,
        [scriptAbs, ...args],
        {
          cwd: root,
          timeout,
          maxBuffer: 2 * 1024 * 1024,
          signal: options.signal
        },
        (error, stdout, stderr) => {
          if (!error) {
            resolvePromise({ exitCode: 0, stdout, stderr, spawnError: null })
            return
          }
          const err = error as NodeJS.ErrnoException & { code?: string | number; killed?: boolean }
          if (typeof err.code === 'number') {
            resolvePromise({ exitCode: err.code, stdout, stderr, spawnError: null })
            return
          }
          resolvePromise({
            exitCode: null,
            stdout,
            stderr,
            spawnError: err.message
          })
        }
      )
    })

  return invoke(nodeBin).then((first) => {
    if (
      first.spawnError &&
      /ENOENT/i.test(first.spawnError) &&
      !process.versions.electron &&
      process.execPath
    ) {
      return invoke(process.execPath)
    }
    return first
  })
}

function toWiringFinding(raw: unknown): WiringFinding | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  const detail = typeof obj.detail === 'string' ? obj.detail : ''
  if (!detail) return null
  return {
    check: typeof obj.check === 'string' ? obj.check : 'check',
    path: typeof obj.path === 'string' ? obj.path : null,
    line: typeof obj.line === 'number' ? obj.line : null,
    detail,
    fix: typeof obj.fix === 'string' ? obj.fix : null
  }
}

export async function enrichWorkspaceWithCli(
  base: WorkspaceSnapshot,
  options: { signal?: AbortSignal } = {}
): Promise<WorkspaceSnapshot> {
  if (!base.workspacePath) return { ...base, enriched: true }
  if (base.statusKind === 'no-workspace' || base.statusKind === 'not-joycraft' || base.statusKind === 'remote-unsupported') {
    return { ...base, enriched: true }
  }
  const root = base.workspacePath
  if (!base.health.runtimeAvailable) {
    return { ...base, enriched: true }
  }

  let snapshot = base
  const configRes = await runNodeScript(root, '.joycraft/runtime/config.mjs', ['--root', root], {
    signal: options.signal,
    timeoutMs: 10_000
  })

  if (configRes.exitCode === 1) {
    const errMsg = configRes.stderr.trim() || configRes.stdout.trim() || 'Invalid joycraft.yaml'
    return {
      ...snapshot,
      statusKind: 'config-error',
      statusLabel: 'Config error',
      statusDetail: errMsg,
      configError: errMsg,
      configPath: 'joycraft.yaml',
      enriched: true,
      enrichmentError: null
    }
  }

  if (configRes.exitCode === 0 && configRes.stdout.trim()) {
    try {
      const cfg = JSON.parse(configRes.stdout) as { paths?: Partial<JoycraftPaths> }
      if (
        cfg.paths &&
        typeof cfg.paths.features === 'string' &&
        typeof cfg.paths.archive === 'string' &&
        typeof cfg.paths.context === 'string'
      ) {
        const cliPaths: JoycraftPaths = {
          features: cfg.paths.features,
          archive: cfg.paths.archive,
          context: cfg.paths.context
        }
        if (
          cliPaths.features !== snapshot.paths.features ||
          cliPaths.archive !== snapshot.paths.archive ||
          cliPaths.context !== snapshot.paths.context
        ) {
          const [features, archived] = await Promise.all([
            scanActiveFeatures(root, cliPaths.features),
            scanArchiveFeatures(root, cliPaths.archive)
          ])
          snapshot = {
            ...snapshot,
            paths: cliPaths,
            features,
            archived,
            statusDetail: `${features.length} active ${features.length === 1 ? 'feature' : 'features'} in ${cliPaths.features}.`,
            context: { ...snapshot.context, contextDir: cliPaths.context }
          }
        }
      }
    } catch {
      // Keep direct parsed paths if stdout wasn't parseable
    }
  }

  if (snapshot.statusKind === 'config-error') {
    return { ...snapshot, enriched: true }
  }

  const [statusRes, wiringRes] = await Promise.all([
    runNodeScript(root, '.joycraft/runtime/status.mjs', ['--root', root], {
      signal: options.signal,
      timeoutMs: 15_000
    }),
    runNodeScript(root, '.joycraft/runtime/wiring.mjs', ['--root', root], {
      signal: options.signal,
      timeoutMs: 10_000
    })
  ])

  let features = snapshot.features.map((f) => ({
    ...f,
    specs: f.specs.map((s) => ({ ...s })),
    errors: [...f.errors],
    questions: [...f.questions]
  }))
  let worktrees: WorktreeCounts | null = snapshot.health.worktrees
  let enrichmentError: string | null = null

  // status.mjs prints valid JSON on BOTH exit 0 and exit 2
  if (statusRes.exitCode === 0 || statusRes.exitCode === 2) {
    try {
      const parsed = JSON.parse(statusRes.stdout) as {
        features?: Array<{
          feature: string
          queuePath: string
          pendingJournal?: boolean
          next?: { command?: string } | string | null
        }>
        drift?: Array<{
          feature: string
          specId: number
          file: string
          queue: string
          frontmatter: string
          reason?: string
        }>
        problems?: Array<{ queuePath?: string; specPath?: string; path?: string; problem: string }>
        questions?: Array<{
          feature: string
          specId: number
          class: 'follow-up' | 'decision-needed'
          id: string
          summary: string
          at?: string
        }>
        worktrees?: WorktreeCounts | null
      }

      if (parsed.worktrees && typeof parsed.worktrees.owned === 'number') {
        worktrees = parsed.worktrees
      }

      const byQueue = new Map<string, FeatureItem>()
      const bySlug = new Map<string, FeatureItem>()
      for (const f of features) {
        if (f.queuePath) byQueue.set(f.queuePath, f)
        bySlug.set(f.slug, f)
      }

      for (const sf of parsed.features ?? []) {
        const target = byQueue.get(sf.queuePath) ?? bySlug.get(sf.feature)
        if (!target) continue
        if (sf.pendingJournal) {
          const msg = `Pending completion journal on ${sf.queuePath}`
          if (!target.errors.includes(msg)) target.errors.push(msg)
        }
        if (typeof sf.next === 'string') target.nextCommand = sf.next
        else if (sf.next && typeof sf.next === 'object' && typeof sf.next.command === 'string') {
          target.nextCommand = sf.next.command
        }
      }

      for (const p of parsed.problems ?? []) {
        const refPath = p.queuePath ?? p.specPath ?? p.path ?? ''
        const target = features.find((f) => refPath.startsWith(`${f.folder}/`) || refPath === f.queuePath)
        if (target && !target.errors.includes(p.problem)) {
          target.errors.push(p.problem)
        }
      }

      for (const d of parsed.drift ?? []) {
        const target =
          features.find((f) => d.file.startsWith(`${f.folder}/`)) ?? bySlug.get(d.feature)
        if (!target) continue
        const spec = target.specs.find((s) => s.id === d.specId || s.path === d.file)
        if (spec) {
          if (!spec.drifted) target.driftCount += 1
          spec.drifted = true
          spec.frontmatterStatus = d.frontmatter
          spec.driftReason = d.reason ?? `Queue is "${d.queue}" but frontmatter is "${d.frontmatter}".`
        }
      }

      for (const q of parsed.questions ?? []) {
        const target = bySlug.get(q.feature)
        if (!target) continue
        const entry: FeatureQuestion = {
          specId: q.specId,
          class: q.class,
          id: q.id,
          summary: q.summary,
          at: typeof q.at === 'string' ? q.at : null
        }
        if (!target.questions.some((existing) => existing.id === entry.id && existing.specId === entry.specId)) {
          target.questions.push(entry)
        }
      }

      features = features.map((f) => {
        const recomputed = computeFeatureStatus({
          errors: f.errors,
          driftCount: f.driftCount,
          decisions: f.decisions,
          specCounts: f.specCounts,
          hasQueue: f.queuePath !== null
        })
        return {
          ...f,
          statusKind: recomputed.statusKind,
          statusLabel: recomputed.statusLabel,
          statusTone: recomputed.statusTone,
          statusReason: recomputed.statusReason,
          readyToArchive: recomputed.readyToArchive
        }
      })
    } catch (err) {
      enrichmentError = `Could not parse status.mjs output: ${err instanceof Error ? err.message : String(err)}`
    }
  } else if (statusRes.spawnError || statusRes.exitCode === 1) {
    enrichmentError =
      statusRes.stderr.trim() || statusRes.spawnError || `status.mjs failed with exit ${statusRes.exitCode}`
  }

  let wiringStatus: HealthOverview['wiringStatus'] = snapshot.health.wiringStatus
  let wiringFindings: WiringFinding[] = []
  let wiringAdvice: WiringFinding[] = []
  let wiringError: string | null = null

  if (wiringRes.exitCode === 0 || wiringRes.exitCode === 2) {
    try {
      const parsed = JSON.parse(wiringRes.stdout) as {
        wired?: boolean
        findings?: unknown[]
        advice?: unknown[]
      }
      wiringStatus = parsed.wired ? 'wired' : 'unwired'
      wiringFindings = (parsed.findings ?? [])
        .map(toWiringFinding)
        .filter((f): f is WiringFinding => f !== null)
      wiringAdvice = (parsed.advice ?? [])
        .map(toWiringFinding)
        .filter((f): f is WiringFinding => f !== null)
    } catch (err) {
      wiringStatus = 'error'
      wiringError = `Could not parse wiring.mjs output: ${err instanceof Error ? err.message : String(err)}`
    }
  } else {
    wiringStatus = 'error'
    wiringError =
      wiringRes.stderr.trim() || wiringRes.spawnError || `wiring.mjs exited with ${wiringRes.exitCode}`
  }

  return {
    ...snapshot,
    features,
    health: {
      ...snapshot.health,
      wiringStatus,
      wiringFindings,
      wiringAdvice,
      wiringError,
      worktrees
    },
    enriched: true,
    enrichmentError,
    scannedAt: Date.now()
  }
}

export async function runCleanupCheck(
  root: string,
  options: { signal?: AbortSignal } = {}
): Promise<CleanupResult> {
  const ranAt = Date.now()
  const res = await runNodeScript(root, '.joycraft/runtime/cleanup.mjs', ['--root', root], {
    signal: options.signal,
    timeoutMs: 30_000
  })

  if (res.exitCode === 0 || res.exitCode === 2) {
    try {
      const parsed = JSON.parse(res.stdout) as {
        counts?: Record<string, number>
        findings?: unknown[]
        skipped?: unknown[]
      }
      const findings: CleanupFinding[] = (parsed.findings ?? [])
        .map(toWiringFinding)
        .filter((f): f is CleanupFinding => f !== null)
      const skipped = (parsed.skipped ?? []).map((item) =>
        typeof item === 'string' ? item : JSON.stringify(item)
      )
      return {
        status: findings.length > 0 || res.exitCode === 2 ? 'findings' : 'ok',
        exitCode: res.exitCode,
        counts: parsed.counts && typeof parsed.counts === 'object' ? parsed.counts : {},
        findings,
        skipped,
        error: null,
        ranAt
      }
    } catch (err) {
      return {
        status: 'error',
        exitCode: res.exitCode,
        counts: {},
        findings: [],
        skipped: [],
        error: `Could not parse cleanup.mjs output: ${err instanceof Error ? err.message : String(err)}`,
        ranAt
      }
    }
  }

  return {
    status: 'error',
    exitCode: res.exitCode,
    counts: {},
    findings: [],
    skipped: [],
    error: res.stderr.trim() || res.spawnError || `cleanup.mjs failed (exit ${res.exitCode})`,
    ranAt
  }
}
