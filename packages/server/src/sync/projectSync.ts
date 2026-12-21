import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {
  sanitizeSlug,
  type ActivityEvent,
  type ApiNote,
  type EndpointNode,
  type EndpointPriority,
  type EndpointSource,
  type HttpMethod,
  type HypothesisNode,
  type HypothesisStatus,
  type NoteAuthorKind,
  type NoteColor,
  type NoteLink,
  type NoteReply,
  type ObservationNode,
  type ObservationSeverity,
  type PinState,
  type ProjectStoreStatus,
  type WsEvent,
} from '@apilens/shared'
import type { LensDatabase } from '../db/database.js'

const SUBDIRS = ['endpoints', 'notes', 'hypotheses', 'findings', 'traces', 'reports', 'templates'] as const
const VALID_COLORS = new Set<NoteColor>(['yellow', 'mint', 'pink', 'sky', 'peach', 'lavender'])
const VALID_SEVERITY = new Set<ObservationSeverity>(['info', 'low', 'medium', 'high'])
const VALID_METHODS = new Set<HttpMethod>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])

const NOTE_TEMPLATE_MD = `---
id: note_template_example
title: Ghi chu mau (doi id truoc khi luu)
endpointId: null
color: yellow
tags: [template, review]
authorKind: human
authorName: You
pinned: false
---
Mo ta ngan ve phat hien, gia thuyet hoac cau hoi can kiem tra cho API nay.
`

const FINDING_TEMPLATE_MD = `---
id: obs_template_example
endpointId: service::GET::/api/v1/example
hypothesisId: null
title: Tieu de finding mau
severity: info
traceIds: []
---
Tom tat bang chung va anh huong dua tren traceIds da ghi nhan trong .apilens/traces/index.jsonl.
`

const README_CONTENT = `# .apilens/ — Obsidian-Style API-Lens Vault

This folder is automatically created when you open a project folder in **API-Lens** (just like \`.obsidian/\` in Obsidian).
It is the **single source of truth** shared between **API-Lens UI**, **Humans**, and **AI Agents** (OpenCode, Antigravity/AGY, CLI).
All files inside are **secret-free** (auth tokens stay in API-Lens local Auth Vault).

## Layout

\`\`\`text
.apilens/
├── README.md                  # This contract
├── config.json                # Vault metadata & governance scope (NO secrets)
├── templates/                 # Starter Markdown templates for notes & findings
│   ├── note-template.md
│   └── finding-template.md
├── endpoints/<service>.json   # Normalized API endpoints grouped by service
├── notes/<noteId>.md          # Sticky notes (YAML frontmatter + Markdown body; plain .md also accepted)
├── notes/links.json           # Brainstorm "Connecting the Dots" arrows between notes
├── hypotheses/hypotheses.json # AI / Human hypotheses
├── findings/<obsId>.md        # Evidence-bound observations (linked to real traceIds)
├── traces/index.jsonl         # Append-only redacted HTTP traces (1 JSON line per trace)
└── reports/latest-report.md   # Auto-generated Markdown report snapshot
\`\`\`

## Quick Format for AI Writing Directly

### Sticky Note (\`.apilens/notes/<id>.md\`)
\`\`\`markdown
---
id: note_my_clue
title: Short clue title
endpointId: iam-service::GET::/api/v1/users/me
color: mint
tags: [auth, clue]
authorKind: ai
authorName: agy
pinned: false
---
Freeform markdown note body here.
\`\`\`

### Endpoints (\`.apilens/endpoints/<service>.json\`)
\`\`\`json
[
  {
    "method": "GET",
    "url": "https://example.local/api/v1/items",
    "service": "item-service",
    "summary": "List items",
    "tags": ["inventory"]
  }
]
\`\`\`

### Note Links (\`.apilens/notes/links.json\`)
\`\`\`json
[
  {
    "id": "nlink_1",
    "sourceNoteId": "note_a",
    "targetNoteId": "note_b",
    "label": "supplies userId",
    "color": "#0284c7",
    "authorKind": "ai",
    "authorName": "opencode"
  }
]
\`\`\`
`

function parseScalar(raw: string): unknown {
  const v = raw.trim()
  if (v === '' || v === 'null' || v === '~') return null
  if (v === 'true') return true
  if (v === 'false') return false
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v)
  if (v.startsWith('[') && v.endsWith(']')) {
    const inner = v.slice(1, -1).trim()
    if (!inner) return []
    return inner.split(',').map((item) => item.trim().replace(/^["']|["']$/g, '')).filter(Boolean)
  }
  return v.replace(/^["']|["']$/g, '')
}

function parseFrontmatter(raw: string): { meta: Record<string, unknown>; body: string } {
  const normalized = raw.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) {
    return { meta: {}, body: normalized.trim() }
  }
  const endIdx = normalized.indexOf('\n---\n', 4)
  if (endIdx < 0) {
    return { meta: {}, body: normalized.trim() }
  }
  const header = normalized.slice(4, endIdx)
  const body = normalized.slice(endIdx + 5).trim()
  const meta: Record<string, unknown> = {}
  for (const line of header.split('\n')) {
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    const key = line.slice(0, colon).trim()
    const val = line.slice(colon + 1)
    if (key) meta[key] = parseScalar(val)
  }
  return { meta, body }
}

function formatYamlValue(val: unknown): string {
  if (val === null || val === undefined) return 'null'
  if (typeof val === 'boolean' || typeof val === 'number') return String(val)
  if (Array.isArray(val)) return `[${val.map((x) => String(x).replace(/[\],]/g, '')).join(', ')}]`
  const s = String(val).replace(/\r?\n/g, ' ')
  if (s === '' || /[:#\[\]{},]/.test(s)) return JSON.stringify(s)
  return s
}

function serializeFrontmatter(meta: Record<string, unknown>, body: string): string {
  const lines = ['---']
  for (const [k, v] of Object.entries(meta)) {
    lines.push(`${k}: ${formatYamlValue(v)}`)
  }
  lines.push('---', '', body || '')
  return lines.join('\n')
}

function safeFileName(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]+/g, '_')
}

const REPLIES_MARKER = '\n\n<!-- apilens:replies -->\n'

function serializeNoteBodyWithReplies(content: string, replies: NoteReply[]): string {
  if (!replies || replies.length === 0) return content || ''
  const lines = [
    content || '',
    REPLIES_MARKER.trimEnd(),
    '### AI Q&A / Phản biện',
    ...replies.map((r) => `- **${r.role === 'question' ? 'Hỏi' : 'AI'} (${r.authorName})**: ${r.content.replace(/\r?\n/g, ' ')}`),
    `<!-- apilens:replies-json ${JSON.stringify(replies)} -->`,
  ]
  return lines.join('\n\n').replace(/\n{3,}/g, '\n\n')
}

function splitNoteBodyAndReplies(rawBody: string): { content: string; replies: NoteReply[] } {
  const markerIdx = rawBody.indexOf('<!-- apilens:replies -->')
  if (markerIdx < 0) return { content: rawBody.trim(), replies: [] }
  const content = rawBody.slice(0, markerIdx).trim()
  const jsonMatch = rawBody.match(/<!-- apilens:replies-json (\[\s*[\s\S]*?\s*\]) -->/)
  let replies: NoteReply[] = []
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1])
      if (Array.isArray(parsed)) replies = parsed as NoteReply[]
    } catch {}
  }
  return { content, replies }
}

function writeIfChanged(filePath: string, content: string): boolean {
  try {
    if (fs.existsSync(filePath)) {
      const existing = fs.readFileSync(filePath, 'utf-8')
      if (existing === content) return false
    }
  } catch {}
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content, 'utf-8')
  return true
}

export class ProjectSyncManager {
  private rootPath: string | null = null
  private storeDir: string | null = null
  private watchers: fs.FSWatcher[] = []
  private lastSyncedAt: string | null = null
  private exportTimer: NodeJS.Timeout | null = null
  private importTimer: NodeJS.Timeout | null = null
  private suppressWatcherUntil = 0
  private lastExportedFiles = new Map<string, string>()

  constructor(
    private readonly db: LensDatabase,
    private readonly broadcast: (ev: WsEvent) => void
  ) {}

  private emitActivity(ev: Omit<ActivityEvent, 'id' | 'timestamp'>): void {
    this.broadcast({
      type: 'activity:event',
      data: {
        ...ev,
        id: `act_${crypto.randomBytes(4).toString('hex')}`,
        timestamp: new Date().toISOString(),
      },
    })
  }

  getStatus(): ProjectStoreStatus {
    const snap = this.db.getFullSnapshot(true)
    return {
      active: Boolean(this.storeDir && fs.existsSync(this.storeDir)),
      dir: this.storeDir,
      lastSyncedAt: this.lastSyncedAt,
      counts: {
        endpoints: snap.endpoints.length,
        notes: snap.notes.length,
        noteLinks: snap.noteLinks.length,
        findings: snap.observations.length,
        traces: snap.traces.length,
      },
    }
  }

  private broadcastStatus(): void {
    this.broadcast({ type: 'project_store:status', data: this.getStatus() })
  }

  close(): void {
    if (this.exportTimer) {
      clearTimeout(this.exportTimer)
      this.exportTimer = null
    }
    if (this.importTimer) {
      clearTimeout(this.importTimer)
      this.importTimer = null
    }
    for (const w of this.watchers) {
      try { w.close() } catch {}
    }
    this.watchers = []
  }

  private ensureScaffold(dir: string): void {
    fs.mkdirSync(dir, { recursive: true })
    for (const sub of SUBDIRS) {
      fs.mkdirSync(path.join(dir, sub), { recursive: true })
    }
    writeIfChanged(path.join(dir, 'README.md'), README_CONTENT)
    const tplDir = path.join(dir, 'templates')
    if (!fs.existsSync(path.join(tplDir, 'note-template.md'))) {
      writeIfChanged(path.join(tplDir, 'note-template.md'), NOTE_TEMPLATE_MD)
    }
    if (!fs.existsSync(path.join(tplDir, 'finding-template.md'))) {
      writeIfChanged(path.join(tplDir, 'finding-template.md'), FINDING_TEMPLATE_MD)
    }
  }

  attachRoot(rootPath: string | null, options?: { autoInit?: boolean }): ProjectStoreStatus {
    const prevDir = this.storeDir
    const nextRoot = rootPath ? path.resolve(rootPath) : null
    const nextDir = nextRoot ? path.join(nextRoot, '.apilens') : null
    const isSwitchingVault = Boolean(prevDir && nextDir && prevDir.toLowerCase() !== nextDir.toLowerCase())

    // Flush outgoing vault before closing so zero changes are lost
    if (isSwitchingVault && prevDir && fs.existsSync(prevDir)) {
      this.exportNow()
    }

    this.close()
    this.lastExportedFiles.clear()
    this.rootPath = nextRoot
    if (!this.rootPath || !nextDir) {
      this.storeDir = null
      this.lastSyncedAt = null
      this.broadcastStatus()
      return this.getStatus()
    }

    const exists = fs.existsSync(nextDir) && fs.statSync(nextDir).isDirectory()
    const autoInit = options?.autoInit ?? true
    if (!exists && !autoInit) {
      this.storeDir = null
      this.lastSyncedAt = null
      this.broadcastStatus()
      return this.getStatus()
    }

    if (isSwitchingVault || (prevDir === null && exists)) {
      // Isolate vault data cleanly per project (auth_profiles remain preserved)
      this.db.resetSession(true)
    }

    this.storeDir = nextDir
    this.suppressWatcherUntil = Date.now() + 900
    this.ensureScaffold(nextDir)

    if (exists) {
      this.importFromDisk('project-open')
      this.exportNow()
      this.emitActivity({
        agentId: 'disk',
        kind: 'disk_sync',
        title: `Đã mở Vault .apilens/ (${path.basename(this.rootPath)})`,
        detail: nextDir,
        status: 'ok',
      })
    } else {
      this.exportNow()
      this.emitActivity({
        agentId: 'disk',
        kind: 'disk_sync',
        title: `Đã tự tạo Vault mẫu .apilens/ (${path.basename(this.rootPath)})`,
        detail: 'Gồm config.json, README.md, templates/, endpoints/, notes/, findings/, traces/',
        status: 'ok',
      })
    }

    this.broadcast({ type: 'session:reset', data: this.db.getFullSnapshot() })
    this.startWatchers(nextDir)
    this.broadcastStatus()
    return this.getStatus()
  }

  initStore(rootPath: string): ProjectStoreStatus {
    this.attachRoot(rootPath, { autoInit: true })
    if (this.storeDir) {
      this.exportNow()
      this.emitActivity({
        agentId: 'disk',
        kind: 'disk_sync',
        title: 'Đã khởi tạo thư mục chuẩn .apilens/',
        detail: this.storeDir,
        status: 'ok',
      })
    }
    return this.getStatus()
  }

  private startWatchers(dir: string): void {
    const scheduleImport = (filename?: string | Buffer | null) => {
      const name = filename ? String(filename).replace(/\\/g, '/').toLowerCase() : ''
      if (
        name.startsWith('reports/') ||
        name.startsWith('traces/') ||
        name.startsWith('templates/') ||
        name === 'readme.md' ||
        name === 'workspace.json' ||
        name === 'config.json'
      ) {
        return
      }
      const now = Date.now()
      const waitMs = now < this.suppressWatcherUntil
        ? Math.max(300, this.suppressWatcherUntil - now + 120)
        : 250
      if (this.importTimer) clearTimeout(this.importTimer)
      this.importTimer = setTimeout(() => {
        this.importTimer = null
        this.importFromDisk('disk-watch')
      }, waitMs)
    }

    try {
      const w = fs.watch(dir, { recursive: true }, (_event, filename) => {
        scheduleImport(filename)
      })
      w.on('error', () => {})
      this.watchers.push(w)
    } catch {
      // Fallback: watch each relevant subfolder directly
      for (const sub of ['endpoints', 'notes', 'hypotheses', 'findings']) {
        const subDir = path.join(dir, sub)
        if (!fs.existsSync(subDir)) continue
        try {
          const w = fs.watch(subDir, (_event, filename) => {
            scheduleImport(`${sub}/${filename ?? ''}`)
          })
          w.on('error', () => {})
          this.watchers.push(w)
        } catch {}
      }
    }
  }

  scheduleExport(): void {
    if (!this.storeDir) return
    if (this.exportTimer) clearTimeout(this.exportTimer)
    this.exportTimer = setTimeout(() => {
      this.exportTimer = null
      this.exportNow()
    }, 250)
  }

  private writeTracked(filePath: string, content: string): boolean {
    const changed = writeIfChanged(filePath, content)
    this.lastExportedFiles.set(filePath, content)
    return changed
  }

  exportNow(): void {
    if (!this.storeDir) return
    this.suppressWatcherUntil = Date.now() + 800
    try {
      this.ensureScaffold(this.storeDir)
      const snap = this.db.getFullSnapshot(true)

      // 1. config.json (Obsidian-style vault config, secret-free) + legacy workspace.json
      const configPath = path.join(this.storeDir, 'config.json')
      let createdAt = new Date().toISOString()
      try {
        if (fs.existsSync(configPath)) {
          const oldCfg = JSON.parse(fs.readFileSync(configPath, 'utf-8'))
          if (typeof oldCfg?.createdAt === 'string') createdAt = oldCfg.createdAt
        }
      } catch {}
      const vaultConfig = {
        vaultName: this.rootPath ? path.basename(this.rootPath) : 'api-lens-vault',
        schemaVersion: '1.0',
        createdAt,
        updatedAt: new Date().toISOString(),
        governance: {
          mode: snap.governance.mode,
          allowHosts: snap.governance.allowHosts,
          denyPathPatterns: snap.governance.denyPathPatterns,
          rateLimitPerSec: snap.governance.rateLimitPerSec,
          maxRequestsPerSession: snap.governance.maxRequestsPerSession,
          redactMode: snap.governance.redactMode,
        },
      }
      this.writeTracked(configPath, JSON.stringify(vaultConfig, null, 2))
      const govSafe = { ...vaultConfig.governance, updatedAt: vaultConfig.updatedAt }
      writeIfChanged(path.join(this.storeDir, 'workspace.json'), JSON.stringify(govSafe, null, 2))

      // 2. endpoints/<service>.json
      const epDir = path.join(this.storeDir, 'endpoints')
      const byService = new Map<string, EndpointNode[]>()
      for (const ep of snap.endpoints) {
        const list = byService.get(ep.serviceName) ?? []
        list.push(ep)
        byService.set(ep.serviceName, list)
      }
      const expectedEpFiles = new Set<string>()
      for (const [svc, eps] of byService) {
        const fname = `${safeFileName(svc)}.json`
        expectedEpFiles.add(fname)
        const payload = eps.map((e) => ({
          id: e.id,
          method: e.method,
          url: e.sampleUrl,
          normalizedPath: e.normalizedPath,
          service: e.serviceName,
          summary: e.summary,
          description: e.description,
          tags: e.tags,
          category: e.category,
          priority: e.priority,
          vulnStatus: e.vulnStatus,
          vulnType: e.vulnType,
          pinState: e.pinState,
          notes: e.notes,
          source: e.source,
          authMatrix: e.authMatrix,
        }))
        this.writeTracked(path.join(epDir, fname), JSON.stringify(payload, null, 2))
      }

      // 3. notes/<noteId>.md & notes/links.json
      const notesDir = path.join(this.storeDir, 'notes')
      for (const n of snap.notes) {
        const md = serializeFrontmatter(
          {
            id: n.id,
            title: n.title,
            endpointId: n.endpointId,
            traceId: n.traceId,
            color: n.color,
            tags: n.tags,
            authorKind: n.authorKind,
            authorName: n.authorName,
            pinned: n.pinned,
            posX: n.posX,
            posY: n.posY,
            aiStatus: n.aiStatus,
          },
          serializeNoteBodyWithReplies(n.content, n.replies)
        )
        this.writeTracked(path.join(notesDir, `${safeFileName(n.id)}.md`), md)
      }
      writeIfChanged(path.join(notesDir, 'links.json'), JSON.stringify(snap.noteLinks, null, 2))

      // 4. hypotheses/hypotheses.json
      writeIfChanged(
        path.join(this.storeDir, 'hypotheses', 'hypotheses.json'),
        JSON.stringify(snap.hypotheses, null, 2)
      )

      // 5. findings/<obsId>.md
      const findingsDir = path.join(this.storeDir, 'findings')
      for (const o of snap.observations) {
        const md = serializeFrontmatter(
          {
            id: o.id,
            endpointId: o.endpointId,
            hypothesisId: o.hypothesisId,
            title: o.title,
            severity: o.severity,
            traceIds: o.traceIds,
          },
          o.summary
        )
        this.writeTracked(path.join(findingsDir, `${safeFileName(o.id)}.md`), md)
      }

      // 6. traces/index.jsonl (redacted)
      const jsonl = snap.traces
        .slice()
        .reverse()
        .map((t) =>
          JSON.stringify({
            id: t.id,
            timestamp: t.createdAt,
            agentId: t.agentId,
            profile: t.profileName,
            method: t.method,
            url: t.url,
            endpointId: t.endpointId,
            statusCode: t.statusCode,
            durationMs: t.durationMs,
            sizeBytes: t.sizeBytes,
            bodyHash: t.bodyHash,
            intent: t.intent,
            state: t.state,
            extractedRoutes: t.extractedRoutes,
          })
        )
        .join('\n')
      writeIfChanged(path.join(this.storeDir, 'traces', 'index.jsonl'), jsonl + (jsonl ? '\n' : ''))

      // 7. reports/latest-report.md
      const reportLines: string[] = [
        '# API-Lens Project Report',
        '',
        `- **Updated:** ${new Date().toISOString()}`,
        `- **Endpoints:** ${snap.endpoints.length}`,
        `- **Notes:** ${snap.notes.length} (${snap.noteLinks.length} links)`,
        `- **Traces:** ${snap.traces.length}`,
        `- **Findings:** ${snap.observations.length}`,
        '',
        '## Endpoints',
        '',
        '| Service | Method | Path | Summary |',
        '| --- | --- | --- | --- |',
        ...snap.endpoints.map((e) => `| ${e.serviceName} | ${e.method} | \`${e.normalizedPath}\` | ${e.summary.replace(/\|/g, '/')} |`),
        '',
        '## Notes',
        '',
        ...snap.notes.flatMap((n) => [
          `### ${n.title || n.id} (${n.authorKind}:${n.authorName})`,
          ...(n.endpointId ? [`- API: \`${n.endpointId}\``] : []),
          '',
          n.content,
          '',
        ]),
      ]
      writeIfChanged(path.join(this.storeDir, 'reports', 'latest-report.md'), reportLines.join('\n'))

      this.lastSyncedAt = new Date().toISOString()
      this.broadcastStatus()
    } catch (err) {
      console.error('[ProjectSync] exportNow error:', err)
    }
  }

  importFromDisk(sourceLabel = 'disk-watch'): { changed: number } {
    if (!this.storeDir || !fs.existsSync(this.storeDir)) return { changed: 0 }
    let changed = 0

    try {
      // 0. config.json (restore non-secret vault governance settings on open)
      const configPath = path.join(this.storeDir, 'config.json')
      if (fs.existsSync(configPath) && sourceLabel === 'project-open') {
        try {
          const rawCfg = JSON.parse(fs.readFileSync(configPath, 'utf-8'))
          const g = rawCfg?.governance
          if (g && typeof g === 'object') {
            const curGov = this.db.getGovernance()
            this.db.saveGovernance({
              ...curGov,
              ...(g.mode ? { mode: g.mode } : {}),
              ...(Array.isArray(g.allowHosts) ? { allowHosts: g.allowHosts.map(String) } : {}),
              ...(Array.isArray(g.denyPathPatterns) ? { denyPathPatterns: g.denyPathPatterns.map(String) } : {}),
              ...(typeof g.rateLimitPerSec === 'number' ? { rateLimitPerSec: g.rateLimitPerSec } : {}),
              ...(typeof g.maxRequestsPerSession === 'number' ? { maxRequestsPerSession: g.maxRequestsPerSession } : {}),
              ...(typeof g.redactMode === 'boolean' ? { redactMode: g.redactMode } : {}),
            })
          }
        } catch {}
      }

      // 1. endpoints/*.json
      const epDir = path.join(this.storeDir, 'endpoints')
      if (fs.existsSync(epDir)) {
        for (const fname of fs.readdirSync(epDir)) {
          if (!fname.endsWith('.json')) continue
          const full = path.join(epDir, fname)
          try {
            const raw = fs.readFileSync(full, 'utf-8')
            if (this.lastExportedFiles.get(full) === raw) continue
            const parsed = JSON.parse(raw)
            const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.endpoints) ? parsed.endpoints : [])
            const defaultSvc = path.basename(fname, '.json')
            for (const item of list) {
              const rawUrl = String(item?.url || item?.sampleUrl || '').trim()
              if (!rawUrl) continue
              const mUpper = String(item?.method || 'GET').toUpperCase() as HttpMethod
              const method = VALID_METHODS.has(mUpper) ? mUpper : 'GET'
              const res = this.db.upsertEndpoint({
                method,
                url: rawUrl,
                service: item?.service || item?.serviceName || defaultSvc,
                summary: typeof item?.summary === 'string' ? item.summary : undefined,
                description: typeof item?.description === 'string' ? item.description : undefined,
                tags: Array.isArray(item?.tags) ? item.tags.map(String) : undefined,
                category: typeof item?.category === 'string' ? item.category : undefined,
                priority: (item?.priority && ['critical', 'high', 'medium', 'low', 'noise'].includes(item.priority))
                  ? (item.priority as EndpointPriority)
                  : undefined,
                vulnStatus: (item?.vulnStatus && ['none', 'suspected', 'confirmed'].includes(item.vulnStatus))
                  ? (item.vulnStatus as 'none' | 'suspected' | 'confirmed')
                  : undefined,
                vulnType: typeof item?.vulnType === 'string' ? item.vulnType : undefined,
                source: (item?.source || 'manual') as EndpointSource,
                isNewOnCreate: true,
              })
              const patchExtra: Partial<{
                pinState: PinState
                category: string
                priority: EndpointPriority
                vulnStatus: 'none' | 'suspected' | 'confirmed'
                vulnType: string
              }> = {}
              if (item?.pinState && ['normal', 'focus', 'out_of_scope'].includes(item.pinState)) {
                patchExtra.pinState = item.pinState as PinState
              }
              if (typeof item?.category === 'string') patchExtra.category = item.category
              if (item?.priority && ['critical', 'high', 'medium', 'low', 'noise'].includes(item.priority)) {
                patchExtra.priority = item.priority as EndpointPriority
              }
              if (item?.vulnStatus && ['none', 'suspected', 'confirmed'].includes(item.vulnStatus)) {
                patchExtra.vulnStatus = item.vulnStatus as 'none' | 'suspected' | 'confirmed'
              }
              if (typeof item?.vulnType === 'string') patchExtra.vulnType = item.vulnType
              if (Object.keys(patchExtra).length > 0) {
                this.db.updateEndpoint(res.endpoint.id, patchExtra)
              }
              if (item?.authMatrix && typeof item.authMatrix === 'object' && Object.keys(item.authMatrix).length > 0) {
                this.db.setEndpointAuthMatrix(res.endpoint.id, item.authMatrix)
              }
              if (res.created) {
                changed += 1
                this.broadcast({ type: 'service:upserted', data: res.service })
                this.broadcast({ type: 'endpoint:upserted', data: this.db.getEndpoint(res.endpoint.id) ?? res.endpoint })
              }
            }
          } catch {}
        }
      }

      // 2. notes/*.md
      const notesDir = path.join(this.storeDir, 'notes')
      if (fs.existsSync(notesDir)) {
        for (const fname of fs.readdirSync(notesDir)) {
          if (!fname.endsWith('.md')) continue
          const full = path.join(notesDir, fname)
          try {
            const raw = fs.readFileSync(full, 'utf-8')
            if (this.lastExportedFiles.get(full) === raw) continue
            const { meta, body: rawBody } = parseFrontmatter(raw)
            const { content: body, replies } = splitNoteBodyAndReplies(rawBody)
            const base = path.basename(fname, '.md')
            const id = typeof meta.id === 'string' && meta.id.trim()
              ? meta.id.trim()
              : (base.startsWith('note_') ? base : `note_${sanitizeSlug(base) || 'disk'}`)
            const headingMatch = body.match(/^#\s+(.+)$/m)
            const title = typeof meta.title === 'string'
              ? meta.title
              : (headingMatch ? headingMatch[1].trim() : base)
            const colorCandidate = String(meta.color || 'yellow') as NoteColor
            const color: NoteColor = VALID_COLORS.has(colorCandidate) ? colorCandidate : 'yellow'
            const authorKind: NoteAuthorKind = meta.authorKind === 'human' ? 'human' : 'ai'
            const authorName = typeof meta.authorName === 'string' && meta.authorName
              ? meta.authorName
              : (authorKind === 'human' ? 'You' : 'disk-ai')
            const tags = Array.isArray(meta.tags) ? meta.tags.map(String) : []
            const existing = this.db.getNote(id)
            const aiStatusRaw = String(meta.aiStatus || (replies.length > 0 ? 'answered' : 'idle'))
            const aiStatus: ApiNote['aiStatus'] =
              aiStatusRaw === 'thinking' || aiStatusRaw === 'answered' || aiStatusRaw === 'error'
                ? aiStatusRaw
                : 'idle'
            const unchanged = existing &&
              existing.title === title &&
              existing.content === body &&
              existing.color === color &&
              existing.endpointId === (meta.endpointId ? String(meta.endpointId) : null) &&
              JSON.stringify(existing.tags) === JSON.stringify(tags) &&
              JSON.stringify(existing.replies) === JSON.stringify(replies)

            if (!unchanged) {
              const saved: ApiNote = this.db.upsertNote({
                id,
                title,
                content: body,
                endpointId: meta.endpointId ? String(meta.endpointId) : null,
                traceId: meta.traceId ? String(meta.traceId) : null,
                color,
                tags,
                authorKind,
                authorName,
                pinned: Boolean(meta.pinned),
                posX: typeof meta.posX === 'number' ? meta.posX : undefined,
                posY: typeof meta.posY === 'number' ? meta.posY : undefined,
                replies: replies.length > 0 ? replies : (existing?.replies ?? []),
                aiStatus,
              })
              changed += 1
              this.broadcast({ type: 'note:upserted', data: saved })
            }
          } catch {}
        }

        // notes/links.json
        const linksFile = path.join(notesDir, 'links.json')
        if (fs.existsSync(linksFile)) {
          try {
            const parsed = JSON.parse(fs.readFileSync(linksFile, 'utf-8'))
            if (Array.isArray(parsed)) {
              const existingLinks = this.db.listNoteLinks()
              for (const l of parsed) {
                if (!l?.sourceNoteId || !l?.targetNoteId) continue
                const prev = l.id ? existingLinks.find((x) => x.id === l.id) : undefined
                if (prev && prev.label === (l.label ?? '') && prev.color === (l.color ?? '#1e293b')) continue
                const saved: NoteLink = this.db.upsertNoteLink({
                  id: typeof l.id === 'string' ? l.id : undefined,
                  sourceNoteId: String(l.sourceNoteId),
                  targetNoteId: String(l.targetNoteId),
                  label: typeof l.label === 'string' ? l.label : 'relates to',
                  color: typeof l.color === 'string' ? l.color : '#1e293b',
                  authorKind: l.authorKind === 'human' ? 'human' : 'ai',
                  authorName: typeof l.authorName === 'string' ? l.authorName : 'disk-ai',
                })
                changed += 1
                this.broadcast({ type: 'note_link:upserted', data: saved })
              }
            }
          } catch {}
        }
      }

      // 3. hypotheses/hypotheses.json
      const hypFile = path.join(this.storeDir, 'hypotheses', 'hypotheses.json')
      if (fs.existsSync(hypFile)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(hypFile, 'utf-8'))
          if (Array.isArray(parsed)) {
            const existingHyps = this.db.getFullSnapshot(true).hypotheses
            for (const h of parsed) {
              if (!h?.statement) continue
              const prev = h.id ? existingHyps.find((x) => x.id === h.id) : undefined
              if (prev && prev.statement === h.statement && prev.status === (h.status || 'open')) continue
              const saved: HypothesisNode = this.db.upsertHypothesis({
                id: typeof h.id === 'string' ? h.id : undefined,
                endpointId: h.endpointId ? String(h.endpointId) : null,
                statement: String(h.statement),
                status: (h.status || 'open') as HypothesisStatus,
                agentId: typeof h.agentId === 'string' ? h.agentId : 'disk-ai',
              })
              changed += 1
              this.broadcast({ type: 'hypothesis:upserted', data: saved })
            }
          }
        } catch {}
      }

      // 4. findings/*.md
      const findingsDir = path.join(this.storeDir, 'findings')
      if (fs.existsSync(findingsDir)) {
        const existingObs = this.db.getFullSnapshot(true).observations
        const seenIds = new Set(existingObs.map((o) => o.id))
        const seenByKey = new Map<string, string>()
        for (const o of existingObs) {
          seenByKey.set(`${o.endpointId}::${o.title}`, `${o.severity}::${o.summary.trim()}::${o.traceIds.join(',')}`)
        }
        for (const fname of fs.readdirSync(findingsDir)) {
          if (!fname.endsWith('.md')) continue
          const full = path.join(findingsDir, fname)
          try {
            const raw = fs.readFileSync(full, 'utf-8')
            if (this.lastExportedFiles.get(full) === raw) continue
            const { meta, body } = parseFrontmatter(raw)
            const metaId = typeof meta.id === 'string' && meta.id.trim() ? meta.id.trim() : undefined
            const traceIds = Array.isArray(meta.traceIds) ? meta.traceIds.map(String).filter(Boolean) : []
            const title = typeof meta.title === 'string' ? meta.title : path.basename(fname, '.md')
            const endpointId = typeof meta.endpointId === 'string' ? meta.endpointId : ''
            if (!endpointId || traceIds.length === 0) continue
            const sevRaw = String(meta.severity || 'info') as ObservationSeverity
            const severity = VALID_SEVERITY.has(sevRaw) ? sevRaw : 'info'
            const dedupKey = `${endpointId}::${title}`
            const fingerprint = `${severity}::${body.trim()}::${traceIds.join(',')}`
            if (metaId && seenIds.has(metaId)) continue
            if (seenByKey.has(dedupKey)) {
              if (
                sourceLabel === 'project-open' &&
                /^obs_[0-9a-f]{8}\.md$/i.test(fname) &&
                seenByKey.get(dedupKey) === fingerprint
              ) {
                try { fs.unlinkSync(full) } catch {}
              }
              continue
            }
            const created: ObservationNode = this.db.createObservation({
              id: metaId,
              endpointId,
              hypothesisId: meta.hypothesisId ? String(meta.hypothesisId) : null,
              title,
              severity,
              summary: body,
              traceIds,
            })
            seenIds.add(created.id)
            if (metaId) seenIds.add(metaId)
            seenByKey.set(dedupKey, fingerprint)
            changed += 1
            this.broadcast({ type: 'observation:created', data: created })
          } catch {}
        }
      }

      // 5. traces/index.jsonl (restore redacted trace summaries when re-opening a vault)
      if (sourceLabel === 'project-open') {
        const traceFile = path.join(this.storeDir, 'traces', 'index.jsonl')
        if (fs.existsSync(traceFile)) {
          const lines = fs.readFileSync(traceFile, 'utf-8').split(/\r?\n/).filter(Boolean)
          for (const line of lines.slice(-500)) {
            try {
              const t = JSON.parse(line)
              if (!t?.id || !t?.url || !t?.endpointId) continue
              if (this.db.getTrace(String(t.id))) continue
              let svcName = 'default'
              let normPath = String(t.url)
              try {
                const ep = this.db.getEndpoint(String(t.endpointId))
                if (ep) {
                  svcName = ep.serviceName
                  normPath = ep.normalizedPath
                } else {
                  normPath = new URL(String(t.url)).pathname
                }
              } catch {}
              this.db.insertTrace({
                id: String(t.id),
                endpointId: String(t.endpointId),
                serviceName: svcName,
                agentId: String(t.agentId || 'ai'),
                profileName: String(t.profile || 'anon'),
                method: (VALID_METHODS.has(String(t.method || 'GET').toUpperCase() as HttpMethod)
                  ? String(t.method).toUpperCase()
                  : 'GET') as HttpMethod,
                url: String(t.url),
                normalizedPath: normPath,
                intent: String(t.intent || ''),
                parentTraceId: null,
                hypothesisId: null,
                derivedNote: null,
                requestHeaders: {},
                requestBody: '',
                statusCode: Number(t.statusCode || 0),
                responseHeaders: {},
                responseBody: '',
                contentType: 'application/json',
                durationMs: Number(t.durationMs || 0),
                sizeBytes: Number(t.sizeBytes || 0),
                bodyHash: String(t.bodyHash || ''),
                extractedRoutes: Array.isArray(t.extractedRoutes) ? t.extractedRoutes.map(String) : [],
                state: (t.state || 'completed') as any,
                errorMessage: null,
                createdAt: String(t.timestamp || new Date().toISOString()),
              })
              this.db.upsertAgent(String(t.agentId || 'ai'), { status: 'idle', lastIntent: String(t.intent || ''), incRequest: true })
            } catch {}
          }
          this.db.rebuildAllAuthMatricesFromTraces()
        }
      }

      this.lastSyncedAt = new Date().toISOString()
      if (changed > 0) {
        this.emitActivity({
          agentId: 'disk',
          kind: 'disk_sync',
          title: `Đồng bộ +${changed} mục từ .apilens/`,
          detail: `Nguồn: ${sourceLabel}`,
          status: 'ok',
        })
      }
      this.broadcastStatus()
    } catch (err) {
      console.error('[ProjectSync] importFromDisk error:', err)
    }

    return { changed }
  }
}
