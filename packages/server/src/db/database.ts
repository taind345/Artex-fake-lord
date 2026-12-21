import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {
  classifyEndpoint,
  makeEndpointId,
  redactHeaders,
  redactText,
  sanitizeSlug,
  type AgentNode,
  type AgentStatus,
  type ApiNote,
  type AuthMatrixCell,
  type AuthProfilePublic,
  type CompactMapSummary,
  type EndpointEdge,
  type EndpointNode,
  type EndpointPriority,
  type EndpointSource,
  type FullSnapshot,
  type GovernanceConfig,
  type HttpMethod,
  type HypothesisNode,
  type HypothesisStatus,
  type ImportEndpointCandidate,
  type NoteAuthorKind,
  type NoteColor,
  type NoteLink,
  type NoteReply,
  type ObservationNode,
  type ObservationSeverity,
  type PinState,
  type ServiceNode,
  type TraceRecord,
  type VulnStatus,
  type WorkspaceConfig,
} from '@apilens/shared'

const AGENT_COLORS = [
  '#22d3ee', // cyan
  '#a78bfa', // violet
  '#34d399', // emerald
  '#fbbf24', // amber
  '#fb7185', // rose
  '#60a5fa', // blue
  '#f472b6', // pink
]

const DEFAULT_GOVERNANCE: GovernanceConfig = {
  mode: 'read_only',
  autoApprove: false,
  paused: false,
  allowHosts: [],
  denyPathPatterns: ['/logout', '/delete', '/remove', '/reset-password', '/send-mail', '/transfer'],
  rateLimitPerSec: 10,
  maxRequestsPerSession: 500,
  requestsUsed: 0,
  redactMode: true,
  allowedWriteMethodsInSession: [],
}

export interface StoredAuthProfile {
  name: string
  label: string
  headerName: string
  authScheme: 'Bearer' | 'Basic' | 'Cookie' | 'Custom' | 'None'
  secretValue: string
  notes: string
  updatedAt: string
}

export class LensDatabase {
  private readonly db: DatabaseSync

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec('PRAGMA foreign_keys = OFF;')
    this.migrate()
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS services (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        host TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS endpoints (
        id TEXT PRIMARY KEY,
        service_id TEXT NOT NULL,
        service_name TEXT NOT NULL,
        host TEXT NOT NULL,
        resource_group TEXT NOT NULL,
        method TEXT NOT NULL,
        normalized_path TEXT NOT NULL,
        sample_url TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'manual',
        tags_json TEXT NOT NULL DEFAULT '[]',
        category TEXT NOT NULL DEFAULT '',
        priority TEXT NOT NULL DEFAULT 'medium',
        vuln_status TEXT NOT NULL DEFAULT 'none',
        vuln_type TEXT NOT NULL DEFAULT '',
        pin_state TEXT NOT NULL DEFAULT 'normal',
        is_new INTEGER NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        auth_matrix_json TEXT NOT NULL DEFAULT '{}',
        pos_x REAL,
        pos_y REAL,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS endpoint_edges (
        id TEXT PRIMARY KEY,
        source_endpoint_id TEXT NOT NULL,
        target_endpoint_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        json_path_source TEXT NOT NULL DEFAULT '',
        param_target TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        color TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'idle',
        current_endpoint_id TEXT,
        last_intent TEXT NOT NULL DEFAULT '',
        request_count INTEGER NOT NULL DEFAULT 0,
        last_active_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS hypotheses (
        id TEXT PRIMARY KEY,
        endpoint_id TEXT,
        statement TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        agent_id TEXT NOT NULL DEFAULT 'ai',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS traces (
        id TEXT PRIMARY KEY,
        endpoint_id TEXT NOT NULL,
        service_name TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        profile_name TEXT NOT NULL,
        method TEXT NOT NULL,
        url TEXT NOT NULL,
        normalized_path TEXT NOT NULL,
        intent TEXT NOT NULL DEFAULT '',
        parent_trace_id TEXT,
        hypothesis_id TEXT,
        derived_note TEXT,
        request_headers_json TEXT NOT NULL DEFAULT '{}',
        request_body TEXT NOT NULL DEFAULT '',
        status_code INTEGER NOT NULL DEFAULT 0,
        response_headers_json TEXT NOT NULL DEFAULT '{}',
        response_body TEXT NOT NULL DEFAULT '',
        content_type TEXT NOT NULL DEFAULT '',
        duration_ms INTEGER NOT NULL DEFAULT 0,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        body_hash TEXT NOT NULL DEFAULT '',
        extracted_routes_json TEXT NOT NULL DEFAULT '[]',
        state TEXT NOT NULL,
        error_message TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS observations (
        id TEXT PRIMARY KEY,
        endpoint_id TEXT NOT NULL,
        hypothesis_id TEXT,
        title TEXT NOT NULL,
        severity TEXT NOT NULL,
        summary TEXT NOT NULL,
        trace_ids_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS auth_profiles (
        name TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        header_name TEXT NOT NULL,
        auth_scheme TEXT NOT NULL,
        secret_value TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS governance_state (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS api_notes (
        id TEXT PRIMARY KEY,
        endpoint_id TEXT,
        trace_id TEXT,
        title TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT 'yellow',
        tags_json TEXT NOT NULL DEFAULT '[]',
        author_kind TEXT NOT NULL DEFAULT 'human',
        author_name TEXT NOT NULL DEFAULT 'human',
        pinned INTEGER NOT NULL DEFAULT 0,
        pos_x REAL,
        pos_y REAL,
        replies_json TEXT NOT NULL DEFAULT '[]',
        ai_status TEXT NOT NULL DEFAULT 'idle',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS note_links (
        id TEXT PRIMARY KEY,
        source_note_id TEXT NOT NULL,
        target_note_id TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT '#1e293b',
        author_kind TEXT NOT NULL DEFAULT 'human',
        author_name TEXT NOT NULL DEFAULT 'human',
        created_at TEXT NOT NULL
      );
    `)

    // Safe idempotent migrations for older SQLite DBs
    try {
      this.db.exec(`ALTER TABLE api_notes ADD COLUMN replies_json TEXT NOT NULL DEFAULT '[]';`)
    } catch {}
    try {
      this.db.exec(`ALTER TABLE api_notes ADD COLUMN ai_status TEXT NOT NULL DEFAULT 'idle';`)
    } catch {}
    try {
      this.db.exec(`ALTER TABLE endpoints ADD COLUMN category TEXT NOT NULL DEFAULT '';`)
    } catch {}
    try {
      this.db.exec(`ALTER TABLE endpoints ADD COLUMN priority TEXT NOT NULL DEFAULT 'medium';`)
    } catch {}
    try {
      this.db.exec(`ALTER TABLE endpoints ADD COLUMN vuln_status TEXT NOT NULL DEFAULT 'none';`)
    } catch {}
    try {
      this.db.exec(`ALTER TABLE endpoints ADD COLUMN vuln_type TEXT NOT NULL DEFAULT '';`)
    } catch {}

    // Seed anonymous profile if empty
    const existingAnon = this.db
      .prepare('SELECT name FROM auth_profiles WHERE name = ?')
      .get('anon')
    if (!existingAnon) {
      this.upsertAuthProfile({
        name: 'anon',
        label: 'Anonymous (No Auth)',
        headerName: 'Authorization',
        authScheme: 'None',
        secretValue: '',
        notes: 'Default unauthenticated baseline profile',
      })
    }

    const gov = this.db
      .prepare('SELECT value_json FROM governance_state WHERE key = ?')
      .get('config')
    if (!gov) {
      this.saveGovernance(DEFAULT_GOVERNANCE)
    }
  }

  private now(): string {
    return new Date().toISOString()
  }

  private rowToService(row: Record<string, unknown>, counts: Map<string, { total: number; tested: number }>): ServiceNode {
    const id = String(row.id)
    const c = counts.get(id) ?? { total: 0, tested: 0 }
    return {
      id,
      name: String(row.name),
      host: String(row.host),
      endpointCount: c.total,
      testedCount: c.tested,
      createdAt: String(row.created_at),
    }
  }

  private rowToEndpoint(row: Record<string, unknown>): EndpointNode {
    const pRaw = String(row.priority ?? 'medium')
    const priority: EndpointPriority =
      pRaw === 'critical' || pRaw === 'high' || pRaw === 'medium' || pRaw === 'low' || pRaw === 'noise'
        ? pRaw
        : 'medium'
    return {
      id: String(row.id),
      serviceId: String(row.service_id),
      serviceName: String(row.service_name),
      host: String(row.host),
      resourceGroup: String(row.resource_group),
      method: String(row.method) as HttpMethod,
      normalizedPath: String(row.normalized_path),
      sampleUrl: String(row.sample_url),
      summary: String(row.summary ?? ''),
      description: String(row.description ?? ''),
      source: String(row.source ?? 'manual') as EndpointSource,
      tags: JSON.parse(String(row.tags_json ?? '[]')) as string[],
      category: String(row.category ?? ''),
      priority,
      vulnStatus: (row.vuln_status === 'suspected' || row.vuln_status === 'confirmed'
        ? row.vuln_status
        : 'none') as VulnStatus,
      vulnType: String(row.vuln_type ?? ''),
      pinState: String(row.pin_state ?? 'normal') as PinState,
      isNew: Number(row.is_new ?? 0) === 1,
      notes: String(row.notes ?? ''),
      authMatrix: JSON.parse(String(row.auth_matrix_json ?? '{}')) as Record<string, AuthMatrixCell>,
      posX: typeof row.pos_x === 'number' ? row.pos_x : null,
      posY: typeof row.pos_y === 'number' ? row.pos_y : null,
      firstSeenAt: String(row.first_seen_at),
      lastSeenAt: String(row.last_seen_at),
    }
  }

  private rowToTrace(row: Record<string, unknown>, redact: boolean): TraceRecord {
    const reqHeaders = JSON.parse(String(row.request_headers_json ?? '{}')) as Record<string, string>
    const resHeaders = JSON.parse(String(row.response_headers_json ?? '{}')) as Record<string, string>
    const reqBody = String(row.request_body ?? '')
    const resBody = String(row.response_body ?? '')
    return {
      id: String(row.id),
      endpointId: String(row.endpoint_id),
      serviceName: String(row.service_name),
      agentId: String(row.agent_id),
      profileName: String(row.profile_name),
      method: String(row.method) as HttpMethod,
      url: String(row.url),
      normalizedPath: String(row.normalized_path),
      intent: String(row.intent ?? ''),
      parentTraceId: row.parent_trace_id ? String(row.parent_trace_id) : null,
      hypothesisId: row.hypothesis_id ? String(row.hypothesis_id) : null,
      derivedNote: row.derived_note ? String(row.derived_note) : null,
      requestHeaders: redactHeaders(reqHeaders, redact),
      requestBody: redactText(reqBody, redact),
      statusCode: Number(row.status_code ?? 0),
      responseHeaders: redactHeaders(resHeaders, redact),
      responseBody: redactText(resBody, redact),
      contentType: String(row.content_type ?? ''),
      durationMs: Number(row.duration_ms ?? 0),
      sizeBytes: Number(row.size_bytes ?? 0),
      bodyHash: String(row.body_hash ?? ''),
      extractedRoutes: JSON.parse(String(row.extracted_routes_json ?? '[]')) as string[],
      state: String(row.state) as TraceRecord['state'],
      errorMessage: row.error_message ? String(row.error_message) : null,
      createdAt: String(row.created_at),
    }
  }

  getGovernance(): GovernanceConfig {
    const row = this.db
      .prepare('SELECT value_json FROM governance_state WHERE key = ?')
      .get('config')
    if (!row) return { ...DEFAULT_GOVERNANCE }
    return {
      ...DEFAULT_GOVERNANCE,
      ...(JSON.parse(String(row.value_json)) as Partial<GovernanceConfig>),
    }
  }

  saveGovernance(cfg: GovernanceConfig): GovernanceConfig {
    this.db
      .prepare(
        `INSERT INTO governance_state (key, value_json) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
      )
      .run('config', JSON.stringify(cfg))
    return cfg
  }

  incrementRequestsUsed(): GovernanceConfig {
    const cfg = this.getGovernance()
    cfg.requestsUsed += 1
    return this.saveGovernance(cfg)
  }

  getWorkspace(): WorkspaceConfig {
    const row = this.db
      .prepare('SELECT value_json FROM governance_state WHERE key = ?')
      .get('workspace')
    if (!row) return { currentRoot: null, recentRoots: [] }
    try {
      const parsed = JSON.parse(String(row.value_json)) as Partial<WorkspaceConfig>
      return {
        currentRoot: typeof parsed.currentRoot === 'string' ? parsed.currentRoot : null,
        recentRoots: Array.isArray(parsed.recentRoots)
          ? parsed.recentRoots.filter((p): p is string => typeof p === 'string')
          : [],
      }
    } catch {
      return { currentRoot: null, recentRoots: [] }
    }
  }

  private saveWorkspace(cfg: WorkspaceConfig): WorkspaceConfig {
    this.db
      .prepare(
        `INSERT INTO governance_state (key, value_json) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
      )
      .run('workspace', JSON.stringify(cfg))
    return cfg
  }

  setWorkspaceRoot(rootPath: string): WorkspaceConfig {
    const resolved = path.resolve(rootPath)
    const cur = this.getWorkspace()
    const key = resolved.toLowerCase()
    const recentRoots = [
      resolved,
      ...cur.recentRoots.filter((r) => path.resolve(r).toLowerCase() !== key),
    ].slice(0, 10)
    return this.saveWorkspace({ currentRoot: resolved, recentRoots })
  }

  removeRecentWorkspace(rootPath: string): WorkspaceConfig {
    const resolved = path.resolve(rootPath).toLowerCase()
    const cur = this.getWorkspace()
    const recentRoots = cur.recentRoots.filter((r) => path.resolve(r).toLowerCase() !== resolved)
    const currentRoot =
      cur.currentRoot && path.resolve(cur.currentRoot).toLowerCase() === resolved
        ? recentRoots[0] ?? null
        : cur.currentRoot
    return this.saveWorkspace({ currentRoot, recentRoots })
  }

  upsertAuthProfile(input: {
    name: string
    label?: string
    headerName?: string
    authScheme?: StoredAuthProfile['authScheme']
    secretValue?: string
    notes?: string
  }): AuthProfilePublic {
    const slug = sanitizeSlug(input.name) || 'user'
    const existing = this.getStoredAuthProfile(slug)
    const now = this.now()
    const next: StoredAuthProfile = {
      name: slug,
      label: input.label ?? existing?.label ?? slug,
      headerName: input.headerName ?? existing?.headerName ?? 'Authorization',
      authScheme: input.authScheme ?? existing?.authScheme ?? 'Bearer',
      secretValue: input.secretValue !== undefined ? input.secretValue : (existing?.secretValue ?? ''),
      notes: input.notes ?? existing?.notes ?? '',
      updatedAt: now,
    }
    this.db
      .prepare(
        `INSERT INTO auth_profiles (name, label, header_name, auth_scheme, secret_value, notes, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET
           label = excluded.label,
           header_name = excluded.header_name,
           auth_scheme = excluded.auth_scheme,
           secret_value = excluded.secret_value,
           notes = excluded.notes,
           updated_at = excluded.updated_at`
      )
      .run(
        next.name,
        next.label,
        next.headerName,
        next.authScheme,
        next.secretValue,
        next.notes,
        next.updatedAt
      )
    return {
      name: next.name,
      label: next.label,
      headerName: next.headerName,
      authScheme: next.authScheme,
      hasSecret: next.secretValue.length > 0,
      notes: next.notes,
      updatedAt: next.updatedAt,
    }
  }

  getStoredAuthProfile(name: string): StoredAuthProfile | null {
    const row = this.db
      .prepare('SELECT * FROM auth_profiles WHERE name = ?')
      .get(sanitizeSlug(name) || name)
    if (!row) return null
    return {
      name: String(row.name),
      label: String(row.label),
      headerName: String(row.header_name),
      authScheme: String(row.auth_scheme) as StoredAuthProfile['authScheme'],
      secretValue: String(row.secret_value ?? ''),
      notes: String(row.notes ?? ''),
      updatedAt: String(row.updated_at),
    }
  }

  listAuthProfilesWithSecrets(): StoredAuthProfile[] {
    const rows = this.db.prepare('SELECT * FROM auth_profiles ORDER BY name ASC').all()
    return rows.map((row) => ({
      name: String(row.name),
      label: String(row.label),
      headerName: String(row.header_name),
      authScheme: String(row.auth_scheme) as StoredAuthProfile['authScheme'],
      secretValue: String(row.secret_value ?? ''),
      notes: String(row.notes ?? ''),
      updatedAt: String(row.updated_at),
    }))
  }

  listAuthProfilesPublic(): AuthProfilePublic[] {
    const rows = this.db.prepare('SELECT * FROM auth_profiles ORDER BY name ASC').all()
    return rows.map((row) => ({
      name: String(row.name),
      label: String(row.label),
      headerName: String(row.header_name),
      authScheme: String(row.auth_scheme) as StoredAuthProfile['authScheme'],
      hasSecret: String(row.secret_value ?? '').length > 0,
      notes: String(row.notes ?? ''),
      updatedAt: String(row.updated_at),
    }))
  }

  deleteAuthProfile(name: string): boolean {
    const slug = sanitizeSlug(name)
    if (slug === 'anon') return false
    const res = this.db.prepare('DELETE FROM auth_profiles WHERE name = ?').run(slug)
    return res.changes > 0
  }

  ensureService(serviceName: string, host: string): ServiceNode {
    const id = sanitizeSlug(serviceName) || 'default'
    const existing = this.db.prepare('SELECT * FROM services WHERE id = ?').get(id)
    const now = this.now()
    if (!existing) {
      this.db
        .prepare('INSERT INTO services (id, name, host, created_at) VALUES (?, ?, ?, ?)')
        .run(id, id, host || 'local', now)
    } else if (host && host !== 'local' && String(existing.host) === 'local') {
      this.db.prepare('UPDATE services SET host = ? WHERE id = ?').run(host, id)
    }
    const row = this.db.prepare('SELECT * FROM services WHERE id = ?').get(id)!
    const stats = this.db
      .prepare('SELECT COUNT(*) as total, SUM(CASE WHEN auth_matrix_json != \'{}\' THEN 1 ELSE 0 END) as tested FROM endpoints WHERE service_id = ?')
      .get(id)
    return {
      id: String(row.id),
      name: String(row.name),
      host: String(row.host),
      endpointCount: Number(stats?.total ?? 0),
      testedCount: Number(stats?.tested ?? 0),
      createdAt: String(row.created_at),
    }
  }

  upsertEndpoint(input: ImportEndpointCandidate & { isNewOnCreate?: boolean }): {
    endpoint: EndpointNode
    service: ServiceNode
    created: boolean
  } {
    const cls = classifyEndpoint(input.url, input.service)
    const method = (input.method || 'GET').toUpperCase() as HttpMethod
    const id = makeEndpointId(cls.service, method, cls.normalizedPath)
    const service = this.ensureService(cls.service, cls.host)
    const existingRow = this.db.prepare('SELECT * FROM endpoints WHERE id = ?').get(id)
    const now = this.now()

    if (!existingRow) {
      const sampleUrl = input.url.trim()
      const tags = Array.from(new Set(input.tags ?? []))
      this.db
        .prepare(
          `INSERT INTO endpoints (
            id, service_id, service_name, host, resource_group, method, normalized_path,
            sample_url, summary, description, source, tags_json, category, priority, vuln_status, vuln_type, pin_state, is_new, notes,
            auth_matrix_json, first_seen_at, last_seen_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'normal', ?, '', '{}', ?, ?)`
        )
        .run(
          id,
          service.id,
          service.name,
          cls.host,
          cls.resourceGroup,
          method,
          cls.normalizedPath,
          sampleUrl,
          input.summary ?? '',
          input.description ?? '',
          input.source,
          JSON.stringify(tags),
          input.category ?? '',
          input.priority ?? 'medium',
          input.vulnStatus ?? 'none',
          input.vulnType ?? '',
          input.isNewOnCreate ? 1 : 0,
          now,
          now
        )
      const row = this.db.prepare('SELECT * FROM endpoints WHERE id = ?').get(id)!
      return { endpoint: this.rowToEndpoint(row), service: this.ensureService(cls.service, cls.host), created: true }
    }

    const existing = this.rowToEndpoint(existingRow)
    const mergedTags = Array.from(new Set([...existing.tags, ...(input.tags ?? [])]))
    this.db
      .prepare(
        `UPDATE endpoints SET
          summary = CASE WHEN ? != '' AND summary = '' THEN ? ELSE summary END,
          description = CASE WHEN ? != '' AND description = '' THEN ? ELSE description END,
          tags_json = ?,
          last_seen_at = ?
         WHERE id = ?`
      )
      .run(
        input.summary ?? '',
        input.summary ?? '',
        input.description ?? '',
        input.description ?? '',
        JSON.stringify(mergedTags),
        now,
        id
      )
    const row = this.db.prepare('SELECT * FROM endpoints WHERE id = ?').get(id)!
    return { endpoint: this.rowToEndpoint(row), service, created: false }
  }

  bulkUpsertEndpoints(items: ImportEndpointCandidate[], markNew = true): EndpointNode[] {
    const out: EndpointNode[] = []
    for (const item of items) {
      if (!item.url?.trim()) continue
      const { endpoint } = this.upsertEndpoint({ ...item, isNewOnCreate: markNew })
      out.push(endpoint)
    }
    return out
  }

  updateEndpoint(
    id: string,
    patch: Partial<{
      pinState: PinState
      category: string
      priority: EndpointPriority
      vulnStatus: VulnStatus
      vulnType: string
      notes: string
      summary: string
      tags: string[]
      isNew: boolean
      posX: number | null
      posY: number | null
    }>
  ): EndpointNode | null {
    const row = this.db.prepare('SELECT * FROM endpoints WHERE id = ?').get(id)
    if (!row) return null
    const cur = this.rowToEndpoint(row)
    this.db
      .prepare(
        `UPDATE endpoints SET
          pin_state = ?, category = ?, priority = ?, vuln_status = ?, vuln_type = ?, notes = ?, summary = ?, tags_json = ?, is_new = ?, pos_x = ?, pos_y = ?, last_seen_at = ?
         WHERE id = ?`
      )
      .run(
        patch.pinState ?? cur.pinState,
        patch.category !== undefined ? patch.category : cur.category,
        patch.priority ?? cur.priority,
        patch.vulnStatus ?? cur.vulnStatus,
        patch.vulnType !== undefined ? patch.vulnType : cur.vulnType,
        patch.notes ?? cur.notes,
        patch.summary ?? cur.summary,
        JSON.stringify(patch.tags ?? cur.tags),
        patch.isNew !== undefined ? (patch.isNew ? 1 : 0) : cur.isNew ? 1 : 0,
        patch.posX !== undefined ? patch.posX : cur.posX,
        patch.posY !== undefined ? patch.posY : cur.posY,
        this.now(),
        id
      )
    const updated = this.db.prepare('SELECT * FROM endpoints WHERE id = ?').get(id)!
    return this.rowToEndpoint(updated)
  }

  autoClassifyEndpoint(ep: EndpointNode): { category: string; priority: EndpointPriority } {
    const p = `${ep.normalizedPath} ${ep.summary}`.toLowerCase()
    if (/actuator|prometheus|health|swagger|api-docs|openapi|favicon|robots\.txt|metrics/.test(p)) {
      return { category: 'Noise / Health', priority: 'noise' }
    }
    if (/token|login|logout|auth|refresh|oauth|keycloak|sso|password|role|permission|iam|users\/me/.test(p)) {
      return { category: 'Auth / IAM', priority: 'high' }
    }
    if (/admin|process|schedule|job|config|audit|system|batch/.test(p)) {
      return { category: 'Admin / Process', priority: 'high' }
    }
    if (/file|upload|download|export|import|template|attachment|report/.test(p)) {
      return { category: 'Files / Export', priority: 'medium' }
    }
    if (ep.method === 'DELETE' || ep.method === 'PUT' || ep.method === 'PATCH' || ep.method === 'POST') {
      return { category: 'Write / Mutation', priority: 'medium' }
    }
    return { category: 'Data / Read', priority: 'low' }
  }

  private inferVulnType(text: string): string {
    const t = (text || '').toLowerCase()
    if (/idor/.test(t)) return 'IDOR'
    if (/bfla/.test(t)) return 'BFLA'
    if (/bola/.test(t)) return 'BOLA'
    if (/privilege|leo thang/.test(t)) return 'Privilege Escalation'
    if (/bypass|khong can token|không token|unauth/.test(t)) return 'Auth Bypass'
    if (/phan quyen|phân quyền|access control|\b403\b/.test(t)) return 'Broken Access Control'
    if (/oracle|leak|lo thong tin|lộ thông tin|disclosure|metadata|stack trace/.test(t)) return 'Info Disclosure'
    if (/sqli|sql injection/.test(t)) return 'SQLi'
    if (/xss/.test(t)) return 'XSS'
    if (/ssrf/.test(t)) return 'SSRF'
    if (/cors|csrf/.test(t)) return 'CORS / CSRF'
    if (/rate limit/.test(t)) return 'Rate Limit'
    return 'Security Issue'
  }

  private endpointMatchesText(ep: EndpointNode, lowerText: string): boolean {
    const norm = ep.normalizedPath.toLowerCase().split('?')[0].replace(/\/+$/, '')
    const candidates = new Set<string>()
    const addCand = (p: string) => {
      const cleaned = p.replace(/\/+$/, '')
      const segs = cleaned.split('/').filter(Boolean)
      if (cleaned.length >= 10 && segs.length >= 2) candidates.add(cleaned)
      // Also match static prefix before first {param}
      const braceIdx = cleaned.indexOf('/{')
      if (braceIdx > 0) {
        const prefix = cleaned.slice(0, braceIdx)
        const pSegs = prefix.split('/').filter(Boolean)
        if (prefix.length >= 10 && pSegs.length >= 2) candidates.add(prefix)
      }
    }
    addCand(norm)
    // Strip leading /api/<service> or /api/<service>/v1 prefix to catch shorthand refs like /retry/add-branch-group
    const stripped = norm.replace(/^\/api\/[^/]+(?:\/v\d+)?/, '')
    if (stripped && stripped !== norm) addCand(stripped)
    // Also strip leading /v1
    const strippedV = norm.replace(/^\/v\d+/, '')
    if (strippedV && strippedV !== norm) addCand(strippedV)

    for (const c of candidates) {
      if (lowerText.includes(c)) return true
    }
    return false
  }

  private promoteVulnStatus(
    ep: EndpointNode,
    nextStatus: VulnStatus,
    vulnType: string
  ): { vulnStatus: VulnStatus; vulnType: string } | null {
    const rank: Record<VulnStatus, number> = { none: 0, suspected: 1, confirmed: 2 }
    const mergedStatus = rank[nextStatus] > rank[ep.vulnStatus] ? nextStatus : ep.vulnStatus
    const mergedType =
      mergedStatus !== 'none'
        ? ep.vulnType && ep.vulnType !== 'Security Issue'
          ? ep.vulnType
          : vulnType || ep.vulnType || 'Security Issue'
        : ep.vulnType
    if (mergedStatus === ep.vulnStatus && mergedType === ep.vulnType) return null
    return { vulnStatus: mergedStatus, vulnType: mergedType }
  }

  syncEndpointVulnFromEvidence(evidence: {
    endpointId?: string | null
    title: string
    summary?: string
    severity?: string
    confirmed?: boolean
  }): EndpointNode[] {
    const all = this.listEndpoints()
    const lowerText = `${evidence.title || ''}\n${evidence.summary || ''}`.toLowerCase()
    const targetStatus: VulnStatus =
      evidence.confirmed === true || (evidence.severity && ['critical', 'high', 'medium', 'low'].includes(evidence.severity))
        ? 'confirmed'
        : 'suspected'
    const vType = this.inferVulnType(lowerText)
    const updated: EndpointNode[] = []
    for (const ep of all) {
      const matched =
        (evidence.endpointId && ep.id === evidence.endpointId) ||
        this.endpointMatchesText(ep, lowerText)
      if (!matched) continue
      const promo = this.promoteVulnStatus(ep, targetStatus, vType)
      if (!promo) continue
      const next = this.updateEndpoint(ep.id, promo)
      if (next) updated.push(next)
    }
    return updated
  }

  autoClassifyAllEndpoints(
    reports: Array<{
      title: string
      severity: string
      status: string
      endpointId: string | null
      tags: string[]
      content: string
    }> = []
  ): EndpointNode[] {
    const all = this.listEndpoints()
    const observations = this.getFullSnapshot(true).observations
    const notes = this.listNotes()
    const byId = new Map<string, EndpointNode>(all.map((e) => [e.id, e]))

    // Track promoted vulnerability status without ever downgrading 'confirmed'
    const vulnMap = new Map<string, { vulnStatus: VulnStatus; vulnType: string }>()
    for (const ep of all) {
      vulnMap.set(ep.id, { vulnStatus: ep.vulnStatus, vulnType: ep.vulnType || '' })
    }
    const markVuln = (ep: EndpointNode, status: VulnStatus, vType: string) => {
      const cur = vulnMap.get(ep.id) ?? { vulnStatus: ep.vulnStatus, vulnType: ep.vulnType || '' }
      const promo = this.promoteVulnStatus({ ...ep, vulnStatus: cur.vulnStatus, vulnType: cur.vulnType }, status, vType)
      if (promo) vulnMap.set(ep.id, promo)
    }

    // 1. Cross-reference findings (observations)
    for (const obs of observations) {
      const text = `${obs.title}\n${obs.summary}`.toLowerCase()
      const status: VulnStatus = obs.severity === 'info' ? 'suspected' : 'confirmed'
      const vType = this.inferVulnType(text)
      if (obs.endpointId && byId.has(obs.endpointId)) {
        markVuln(byId.get(obs.endpointId)!, status, vType)
      }
      for (const ep of all) {
        if (this.endpointMatchesText(ep, text)) markVuln(ep, status, vType)
      }
    }

    // 2. Cross-reference Markdown reports
    for (const r of reports) {
      const text = `${r.title}\n${r.content}`.toLowerCase()
      const tagText = `${r.title} ${(r.tags || []).join(' ')}`
      const status: VulnStatus =
        r.status === 'confirmed' || r.status === 'fixed' || ['critical', 'high', 'medium', 'low'].includes(r.severity)
          ? 'confirmed'
          : 'suspected'
      const vType = this.inferVulnType(tagText)
      if (r.endpointId && byId.has(r.endpointId)) {
        markVuln(byId.get(r.endpointId)!, status, vType)
      }
      for (const ep of all) {
        if (this.endpointMatchesText(ep, text)) markVuln(ep, status, vType)
      }
    }

    // 3. Cross-reference sticky notes mentioning vuln keywords
    for (const n of notes) {
      if (!n.endpointId || !byId.has(n.endpointId)) continue
      const hint = `${n.title} ${(n.tags || []).join(' ')}`
      if (/idor|bfla|bola|vuln|bypass|leak|lỗ hổng|phân quyền|oracle/i.test(hint)) {
        markVuln(byId.get(n.endpointId)!, 'suspected', this.inferVulnType(hint))
      }
    }

    // 4. Cross-reference Access Matrix anomalies (0 AI tokens)
    for (const ep of all) {
      const adminKey = Object.keys(ep.authMatrix).find((k) => k.toLowerCase().includes('admin'))
      const adminCell = adminKey ? ep.authMatrix[adminKey] : undefined
      const hasAnomaly = Object.values(ep.authMatrix).some((c) => {
        if (c.profile === 'tunnel' || c.profile.toLowerCase().includes('admin')) return false
        if (!(c.status >= 200 && c.status < 300)) return false
        if (adminCell && c.bodyHash && adminCell.bodyHash && adminCell.bodyHash === c.bodyHash) return true
        if (ep.normalizedPath.toLowerCase().includes('/admin')) return true
        return false
      })
      if (hasAnomaly) {
        markVuln(ep, 'suspected', 'BFLA / Broken Access Control')
      }
    }

    const updated: EndpointNode[] = []
    for (const ep of all) {
      const cls = this.autoClassifyEndpoint(ep)
      const v = vulnMap.get(ep.id)!
      const next = this.updateEndpoint(ep.id, {
        category: cls.category,
        priority: v.vulnStatus === 'confirmed' ? 'critical' : v.vulnStatus === 'suspected' ? 'high' : cls.priority,
        vulnStatus: v.vulnStatus,
        vulnType: v.vulnType,
      })
      if (next) updated.push(next)
    }
    return updated
  }

  bulkClassifyEndpoints(
    updates: Array<{
      id: string
      category?: string
      priority?: EndpointPriority
      vulnStatus?: VulnStatus
      vulnType?: string
      tags?: string[]
    }>
  ): EndpointNode[] {
    const updated: EndpointNode[] = []
    for (const u of updates) {
      const next = this.updateEndpoint(u.id, {
        ...(u.category !== undefined ? { category: u.category } : {}),
        ...(u.priority !== undefined ? { priority: u.priority } : {}),
        ...(u.vulnStatus !== undefined ? { vulnStatus: u.vulnStatus } : {}),
        ...(u.vulnType !== undefined ? { vulnType: u.vulnType } : {}),
        ...(u.tags !== undefined ? { tags: u.tags } : {}),
      })
      if (next) updated.push(next)
    }
    return updated
  }

  /**
   * Token-optimized SQLite query API so AI agents pull only compact matching rows
   * instead of dumping whole JSON/Markdown files into context (~90% fewer tokens).
   */
  queryProjectDb(params: {
    table: 'endpoints' | 'notes' | 'traces' | 'findings' | 'hypotheses'
    service?: string
    category?: string
    priority?: string
    vulnOnly?: boolean
    vulnType?: string
    authorKind?: string
    search?: string
    limit?: number
  }): { table: string; totalMatched: number; items: Array<Record<string, unknown>> } {
    const limit = Math.max(1, Math.min(100, Number(params.limit || 30)))
    const q = (params.search || '').trim().toLowerCase()

    if (params.table === 'endpoints') {
      const rows = this.listEndpoints(params.service).filter((e) => {
        if (params.category && (e.category || '').toLowerCase() !== params.category.toLowerCase()) return false
        if (params.priority && e.priority !== params.priority) return false
        if (params.vulnOnly && e.vulnStatus === 'none') return false
        if (params.vulnType && (e.vulnType || '').toLowerCase() !== params.vulnType.toLowerCase()) return false
        if (
          q &&
          !e.normalizedPath.toLowerCase().includes(q) &&
          !e.summary.toLowerCase().includes(q) &&
          !e.serviceName.toLowerCase().includes(q) &&
          !(e.vulnType || '').toLowerCase().includes(q)
        ) {
          return false
        }
        return true
      })
      return {
        table: 'endpoints',
        totalMatched: rows.length,
        items: rows.slice(0, limit).map((e) => ({
          id: e.id,
          method: e.method,
          path: e.normalizedPath,
          service: e.serviceName,
          category: e.category || '',
          priority: e.priority,
          vulnStatus: e.vulnStatus,
          vulnType: e.vulnType || '',
          summary: e.summary.slice(0, 100),
          tested: Object.keys(e.authMatrix),
        })),
      }
    }

    if (params.table === 'notes') {
      const rows = this.listNotes().filter((n) => {
        if (params.authorKind && n.authorKind !== params.authorKind) return false
        if (
          q &&
          !n.title.toLowerCase().includes(q) &&
          !n.content.toLowerCase().includes(q) &&
          !n.tags.some((t) => t.toLowerCase().includes(q))
        ) {
          return false
        }
        return true
      })
      return {
        table: 'notes',
        totalMatched: rows.length,
        items: rows.slice(0, limit).map((n) => ({
          id: n.id,
          title: n.title,
          endpointId: n.endpointId,
          author: `${n.authorKind}:${n.authorName}`,
          tags: n.tags,
          pinned: n.pinned,
          snippet: n.content.slice(0, 140),
        })),
      }
    }

    if (params.table === 'traces') {
      const rows = this.listTraces(300, true).filter((t) => {
        if (params.service && t.serviceName !== params.service) return false
        if (
          q &&
          !t.normalizedPath.toLowerCase().includes(q) &&
          !t.intent.toLowerCase().includes(q) &&
          !t.agentId.toLowerCase().includes(q)
        ) {
          return false
        }
        return true
      })
      return {
        table: 'traces',
        totalMatched: rows.length,
        items: rows.slice(0, limit).map((t) => ({
          id: t.id,
          method: t.method,
          path: t.normalizedPath,
          status: t.statusCode,
          profile: t.profileName,
          agent: t.agentId,
          intent: t.intent.slice(0, 100),
          durationMs: t.durationMs,
        })),
      }
    }

    if (params.table === 'findings') {
      const obs = this.getFullSnapshot(true).observations.filter((o) => {
        if (
          q &&
          !o.title.toLowerCase().includes(q) &&
          !o.summary.toLowerCase().includes(q) &&
          !o.endpointId.toLowerCase().includes(q)
        ) {
          return false
        }
        return true
      })
      return {
        table: 'findings',
        totalMatched: obs.length,
        items: obs.slice(0, limit).map((o) => ({
          id: o.id,
          endpointId: o.endpointId,
          title: o.title,
          severity: o.severity,
          traceIds: o.traceIds,
          snippet: o.summary.slice(0, 140),
        })),
      }
    }

    const hyps = this.getFullSnapshot(true).hypotheses.filter((h) => {
      if (q && !h.statement.toLowerCase().includes(q) && !(h.endpointId || '').toLowerCase().includes(q)) return false
      return true
    })
    return {
      table: 'hypotheses',
      totalMatched: hyps.length,
      items: hyps.slice(0, limit).map((h) => ({
        id: h.id,
        endpointId: h.endpointId,
        status: h.status,
        agent: h.agentId,
        statement: h.statement.slice(0, 140),
      })),
    }
  }

  deleteEndpoint(id: string): boolean {
    const res = this.db.prepare('DELETE FROM endpoints WHERE id = ?').run(id)
    this.db
      .prepare('DELETE FROM endpoint_edges WHERE source_endpoint_id = ? OR target_endpoint_id = ?')
      .run(id, id)
    return res.changes > 0
  }

  getEndpoint(id: string): EndpointNode | null {
    const row = this.db.prepare('SELECT * FROM endpoints WHERE id = ?').get(id)
    return row ? this.rowToEndpoint(row) : null
  }

  listEndpoints(serviceName?: string): EndpointNode[] {
    const rows = serviceName
      ? this.db
          .prepare('SELECT * FROM endpoints WHERE service_id = ? ORDER BY normalized_path ASC, method ASC')
          .all(sanitizeSlug(serviceName))
      : this.db.prepare('SELECT * FROM endpoints ORDER BY service_id ASC, normalized_path ASC, method ASC').all()
    return rows.map((r) => this.rowToEndpoint(r))
  }

  upsertEdge(input: {
    sourceEndpointId: string
    targetEndpointId: string
    kind?: 'consumes_id_from' | 'derived_from'
    jsonPathSource?: string
    paramTarget?: string
    note?: string
  }): EndpointEdge {
    const kind = input.kind ?? 'consumes_id_from'
    const id = `${input.sourceEndpointId}-->${input.targetEndpointId}::${kind}::${input.paramTarget ?? ''}`
    const now = this.now()
    this.db
      .prepare(
        `INSERT INTO endpoint_edges (id, source_endpoint_id, target_endpoint_id, kind, json_path_source, param_target, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           json_path_source = excluded.json_path_source,
           note = excluded.note`
      )
      .run(
        id,
        input.sourceEndpointId,
        input.targetEndpointId,
        kind,
        input.jsonPathSource ?? '',
        input.paramTarget ?? '',
        input.note ?? '',
        now
      )
    const row = this.db.prepare('SELECT * FROM endpoint_edges WHERE id = ?').get(id)!
    return {
      id: String(row.id),
      sourceEndpointId: String(row.source_endpoint_id),
      targetEndpointId: String(row.target_endpoint_id),
      kind: String(row.kind) as EndpointEdge['kind'],
      jsonPathSource: String(row.json_path_source ?? ''),
      paramTarget: String(row.param_target ?? ''),
      note: String(row.note ?? ''),
      createdAt: String(row.created_at),
    }
  }

  upsertAgent(
    id: string,
    patch: { status?: AgentStatus; currentEndpointId?: string | null; lastIntent?: string; incRequest?: boolean }
  ): AgentNode {
    const slug = sanitizeSlug(id) || 'ai-agent'
    const existing = this.db.prepare('SELECT * FROM agents WHERE id = ?').get(slug)
    const now = this.now()
    if (!existing) {
      const countRow = this.db.prepare('SELECT COUNT(*) as c FROM agents').get()
      const idx = Number(countRow?.c ?? 0) % AGENT_COLORS.length
      const color = AGENT_COLORS[idx]
      this.db
        .prepare(
          `INSERT INTO agents (id, name, color, status, current_endpoint_id, last_intent, request_count, last_active_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          slug,
          id.trim() || slug,
          color,
          patch.status ?? 'idle',
          patch.currentEndpointId ?? null,
          patch.lastIntent ?? '',
          patch.incRequest ? 1 : 0,
          now
        )
    } else {
      const nextCount = Number(existing.request_count ?? 0) + (patch.incRequest ? 1 : 0)
      this.db
        .prepare(
          `UPDATE agents SET
            status = ?, current_endpoint_id = ?, last_intent = ?, request_count = ?, last_active_at = ?
           WHERE id = ?`
        )
        .run(
          patch.status ?? String(existing.status),
          patch.currentEndpointId !== undefined
            ? patch.currentEndpointId
            : (existing.current_endpoint_id ? String(existing.current_endpoint_id) : null),
          patch.lastIntent ?? String(existing.last_intent ?? ''),
          nextCount,
          now,
          slug
        )
    }
    const row = this.db.prepare('SELECT * FROM agents WHERE id = ?').get(slug)!
    return {
      id: String(row.id),
      name: String(row.name),
      color: String(row.color),
      status: String(row.status) as AgentStatus,
      currentEndpointId: row.current_endpoint_id ? String(row.current_endpoint_id) : null,
      lastIntent: String(row.last_intent ?? ''),
      requestCount: Number(row.request_count ?? 0),
      lastActiveAt: String(row.last_active_at),
    }
  }

  private recordEndpointMatrixCell(
    trace: Pick<TraceRecord, 'id' | 'endpointId' | 'profileName' | 'statusCode' | 'sizeBytes' | 'durationMs' | 'bodyHash' | 'state' | 'createdAt'>
  ): boolean {
    if (trace.state !== 'completed' || !(trace.statusCode > 0) || trace.profileName === 'tunnel') {
      return false
    }
    const ep = this.getEndpoint(trace.endpointId)
    if (!ep) return false
    const nextMatrix: Record<string, AuthMatrixCell> = {
      ...ep.authMatrix,
      [trace.profileName]: {
        profile: trace.profileName,
        status: trace.statusCode,
        sizeBytes: trace.sizeBytes,
        durationMs: trace.durationMs,
        bodyHash: trace.bodyHash || '',
        lastTraceId: trace.id,
        updatedAt: trace.createdAt || this.now(),
      },
    }
    const adminKey = Object.keys(nextMatrix).find((k) => k.toLowerCase().includes('admin'))
    const adminCell = adminKey ? nextMatrix[adminKey] : undefined
    const hasAnomaly = Object.values(nextMatrix).some((c) => {
      if (c.profile === 'tunnel' || c.profile.toLowerCase().includes('admin')) return false
      if (!(c.status >= 200 && c.status < 300)) return false
      if (adminCell && c.bodyHash && adminCell.bodyHash && adminCell.bodyHash === c.bodyHash) return true
      if (ep.normalizedPath.toLowerCase().includes('/admin')) return true
      return false
    })
    if (hasAnomaly && ep.vulnStatus === 'none') {
      this.db
        .prepare(
          'UPDATE endpoints SET auth_matrix_json = ?, vuln_status = ?, vuln_type = ?, is_new = 0, last_seen_at = ? WHERE id = ?'
        )
        .run(
          JSON.stringify(nextMatrix),
          'suspected',
          ep.vulnType || 'BFLA / Broken Access Control',
          this.now(),
          ep.id
        )
    } else {
      this.db
        .prepare('UPDATE endpoints SET auth_matrix_json = ?, is_new = 0, last_seen_at = ? WHERE id = ?')
        .run(JSON.stringify(nextMatrix), this.now(), ep.id)
    }
    return true
  }

  setEndpointAuthMatrix(id: string, authMatrix: Record<string, AuthMatrixCell>): void {
    const ep = this.getEndpoint(id)
    if (!ep) return
    const merged: Record<string, AuthMatrixCell> = { ...ep.authMatrix }
    let changed = false
    for (const [k, v] of Object.entries(authMatrix || {})) {
      if (k === 'tunnel' || !v || !(Number(v.status) > 0)) continue
      if (!merged[k] || (v.updatedAt && merged[k].updatedAt && v.updatedAt > merged[k].updatedAt)) {
        merged[k] = v
        changed = true
      }
    }
    if (changed) {
      this.db
        .prepare('UPDATE endpoints SET auth_matrix_json = ?, is_new = 0, last_seen_at = ? WHERE id = ?')
        .run(JSON.stringify(merged), this.now(), ep.id)
    }
  }

  rebuildAllAuthMatricesFromTraces(): number {
    const rows = this.db
      .prepare("SELECT * FROM traces WHERE state = 'completed' AND status_code > 0 ORDER BY created_at ASC")
      .all()
    const touched = new Set<string>()
    for (const row of rows) {
      const tr = this.rowToTrace(row, false)
      if (this.recordEndpointMatrixCell(tr)) {
        touched.add(tr.endpointId)
      }
    }
    return touched.size
  }

  insertTrace(trace: TraceRecord): TraceRecord {
    this.db
      .prepare(
        `INSERT INTO traces (
          id, endpoint_id, service_name, agent_id, profile_name, method, url, normalized_path,
          intent, parent_trace_id, hypothesis_id, derived_note, request_headers_json, request_body,
          status_code, response_headers_json, response_body, content_type, duration_ms, size_bytes,
          body_hash, extracted_routes_json, state, error_message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        trace.id,
        trace.endpointId,
        trace.serviceName,
        trace.agentId,
        trace.profileName,
        trace.method,
        trace.url,
        trace.normalizedPath,
        trace.intent,
        trace.parentTraceId,
        trace.hypothesisId,
        trace.derivedNote,
        JSON.stringify(trace.requestHeaders ?? {}),
        trace.requestBody ?? '',
        trace.statusCode,
        JSON.stringify(trace.responseHeaders ?? {}),
        trace.responseBody ?? '',
        trace.contentType,
        trace.durationMs,
        trace.sizeBytes,
        trace.bodyHash,
        JSON.stringify(trace.extractedRoutes ?? []),
        trace.state,
        trace.errorMessage,
        trace.createdAt
      )
    this.recordEndpointMatrixCell(trace)
    return trace
  }

  updateTrace(trace: TraceRecord): TraceRecord {
    this.db
      .prepare(
        `UPDATE traces SET
          request_headers_json = ?, status_code = ?, response_headers_json = ?, response_body = ?,
          content_type = ?, duration_ms = ?, size_bytes = ?, body_hash = ?,
          extracted_routes_json = ?, state = ?, error_message = ?, derived_note = ?
         WHERE id = ?`
      )
      .run(
        JSON.stringify(trace.requestHeaders ?? {}),
        trace.statusCode,
        JSON.stringify(trace.responseHeaders ?? {}),
        trace.responseBody ?? '',
        trace.contentType,
        trace.durationMs,
        trace.sizeBytes,
        trace.bodyHash,
        JSON.stringify(trace.extractedRoutes ?? []),
        trace.state,
        trace.errorMessage,
        trace.derivedNote,
        trace.id
      )

    this.recordEndpointMatrixCell(trace)
    return trace
  }

  getTrace(id: string, redact = false): TraceRecord | null {
    const row = this.db.prepare('SELECT * FROM traces WHERE id = ?').get(id)
    return row ? this.rowToTrace(row, redact) : null
  }

  listTraces(limit = 300, redact = false): TraceRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM traces ORDER BY created_at DESC LIMIT ?')
      .all(limit)
    return rows.map((r) => this.rowToTrace(r, redact))
  }

  upsertHypothesis(input: {
    id?: string
    endpointId?: string | null
    statement: string
    status?: HypothesisStatus
    agentId?: string
  }): HypothesisNode {
    const id = input.id || `hyp_${crypto.randomBytes(4).toString('hex')}`
    const existing = this.db.prepare('SELECT * FROM hypotheses WHERE id = ?').get(id)
    const now = this.now()
    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO hypotheses (id, endpoint_id, statement, status, agent_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.endpointId ?? null,
          input.statement,
          input.status ?? 'open',
          input.agentId ?? 'ai',
          now,
          now
        )
    } else {
      this.db
        .prepare(
          'UPDATE hypotheses SET statement = ?, status = ?, endpoint_id = ?, updated_at = ? WHERE id = ?'
        )
        .run(
          input.statement || String(existing.statement),
          input.status ?? String(existing.status),
          input.endpointId !== undefined
            ? input.endpointId
            : (existing.endpoint_id ? String(existing.endpoint_id) : null),
          now,
          id
        )
    }
    const row = this.db.prepare('SELECT * FROM hypotheses WHERE id = ?').get(id)!
    return {
      id: String(row.id),
      endpointId: row.endpoint_id ? String(row.endpoint_id) : null,
      statement: String(row.statement),
      status: String(row.status) as HypothesisStatus,
      agentId: String(row.agent_id),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }
  }

  createObservation(input: {
    id?: string
    endpointId: string
    hypothesisId?: string | null
    title: string
    severity: ObservationSeverity
    summary: string
    traceIds: string[]
  }): ObservationNode {
    const id = input.id?.trim() || `obs_${crypto.randomBytes(4).toString('hex')}`
    const now = this.now()
    this.db
      .prepare(
        `INSERT OR REPLACE INTO observations (id, endpoint_id, hypothesis_id, title, severity, summary, trace_ids_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.endpointId,
        input.hypothesisId ?? null,
        input.title,
        input.severity,
        input.summary,
        JSON.stringify(input.traceIds),
        now
      )
    return {
      id,
      endpointId: input.endpointId,
      hypothesisId: input.hypothesisId ?? null,
      title: input.title,
      severity: input.severity,
      summary: input.summary,
      traceIds: input.traceIds,
      createdAt: now,
    }
  }

  private rowToNote(row: Record<string, unknown>): ApiNote {
    let replies: NoteReply[] = []
    try {
      const parsed = JSON.parse(String(row.replies_json ?? '[]'))
      if (Array.isArray(parsed)) replies = parsed as NoteReply[]
    } catch {}
    const aiStatusRaw = String(row.ai_status ?? 'idle')
    const aiStatus: ApiNote['aiStatus'] =
      aiStatusRaw === 'thinking' || aiStatusRaw === 'answered' || aiStatusRaw === 'error'
        ? aiStatusRaw
        : 'idle'
    return {
      id: String(row.id),
      endpointId: row.endpoint_id ? String(row.endpoint_id) : null,
      traceId: row.trace_id ? String(row.trace_id) : null,
      title: String(row.title ?? ''),
      content: String(row.content ?? ''),
      color: String(row.color ?? 'yellow') as NoteColor,
      tags: JSON.parse(String(row.tags_json ?? '[]')) as string[],
      authorKind: (String(row.author_kind ?? 'human') === 'ai' ? 'ai' : 'human') as NoteAuthorKind,
      authorName: String(row.author_name ?? 'human'),
      pinned: Number(row.pinned ?? 0) === 1,
      posX: typeof row.pos_x === 'number' ? row.pos_x : null,
      posY: typeof row.pos_y === 'number' ? row.pos_y : null,
      replies,
      aiStatus,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }
  }

  private rowToNoteLink(row: Record<string, unknown>): NoteLink {
    return {
      id: String(row.id),
      sourceNoteId: String(row.source_note_id),
      targetNoteId: String(row.target_note_id),
      label: String(row.label ?? ''),
      color: String(row.color ?? '#1e293b'),
      authorKind: (String(row.author_kind ?? 'human') === 'ai' ? 'ai' : 'human') as NoteAuthorKind,
      authorName: String(row.author_name ?? 'human'),
      createdAt: String(row.created_at),
    }
  }

  listNotes(endpointId?: string): ApiNote[] {
    const rows = endpointId
      ? this.db
          .prepare('SELECT * FROM api_notes WHERE endpoint_id = ? ORDER BY pinned DESC, updated_at DESC')
          .all(endpointId)
      : this.db
          .prepare('SELECT * FROM api_notes ORDER BY pinned DESC, updated_at DESC')
          .all()
    return rows.map((r) => this.rowToNote(r))
  }

  getNote(id: string): ApiNote | null {
    const row = this.db.prepare('SELECT * FROM api_notes WHERE id = ?').get(id)
    return row ? this.rowToNote(row) : null
  }

  upsertNote(input: {
    id?: string
    endpointId?: string | null
    traceId?: string | null
    title?: string
    content?: string
    color?: NoteColor
    tags?: string[]
    authorKind?: NoteAuthorKind
    authorName?: string
    pinned?: boolean
    posX?: number | null
    posY?: number | null
    replies?: NoteReply[]
    aiStatus?: ApiNote['aiStatus']
  }): ApiNote {
    const id = input.id || `note_${crypto.randomBytes(4).toString('hex')}`
    const existing = this.getNote(id)
    const now = this.now()
    if (!existing) {
      const nextTags = Array.from(new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean)))
      const nextReplies = input.replies ?? []
      this.db
        .prepare(
          `INSERT INTO api_notes (
            id, endpoint_id, trace_id, title, content, color, tags_json,
            author_kind, author_name, pinned, pos_x, pos_y, replies_json, ai_status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.endpointId ?? null,
          input.traceId ?? null,
          input.title ?? '',
          input.content ?? '',
          input.color ?? 'yellow',
          JSON.stringify(nextTags),
          input.authorKind ?? 'human',
          input.authorName ?? 'human',
          input.pinned ? 1 : 0,
          input.posX !== undefined ? input.posX : null,
          input.posY !== undefined ? input.posY : null,
          JSON.stringify(nextReplies),
          input.aiStatus ?? 'idle',
          now,
          now
        )
    } else {
      const nextTags =
        input.tags !== undefined
          ? Array.from(new Set(input.tags.map((t) => t.trim()).filter(Boolean)))
          : existing.tags
      const nextReplies = input.replies !== undefined ? input.replies : existing.replies
      this.db
        .prepare(
          `UPDATE api_notes SET
            endpoint_id = ?, trace_id = ?, title = ?, content = ?, color = ?, tags_json = ?,
            author_kind = ?, author_name = ?, pinned = ?, pos_x = ?, pos_y = ?, replies_json = ?, ai_status = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          input.endpointId !== undefined ? input.endpointId : existing.endpointId,
          input.traceId !== undefined ? input.traceId : existing.traceId,
          input.title !== undefined ? input.title : existing.title,
          input.content !== undefined ? input.content : existing.content,
          input.color !== undefined ? input.color : existing.color,
          JSON.stringify(nextTags),
          input.authorKind !== undefined ? input.authorKind : existing.authorKind,
          input.authorName !== undefined ? input.authorName : existing.authorName,
          input.pinned !== undefined ? (input.pinned ? 1 : 0) : existing.pinned ? 1 : 0,
          input.posX !== undefined ? input.posX : existing.posX,
          input.posY !== undefined ? input.posY : existing.posY,
          JSON.stringify(nextReplies),
          input.aiStatus ?? existing.aiStatus,
          now,
          id
        )
    }
    return this.getNote(id)!
  }

  appendNoteReply(
    noteId: string,
    replyInput: Omit<NoteReply, 'id' | 'createdAt'> & { id?: string },
    aiStatus?: ApiNote['aiStatus']
  ): { note: ApiNote; reply: NoteReply } | null {
    const existing = this.getNote(noteId)
    if (!existing) return null
    const reply: NoteReply = {
      id: replyInput.id || `rep_${crypto.randomBytes(4).toString('hex')}`,
      authorKind: replyInput.authorKind,
      authorName: replyInput.authorName,
      role: replyInput.role,
      content: replyInput.content,
      status: replyInput.status,
      createdAt: this.now(),
    }
    const nextReplies = [...existing.replies, reply]
    const note = this.upsertNote({
      id: noteId,
      replies: nextReplies,
      aiStatus: aiStatus ?? existing.aiStatus,
    })
    return { note, reply }
  }

  updateNoteReply(
    noteId: string,
    replyId: string,
    patch: Partial<Pick<NoteReply, 'content' | 'status' | 'authorName' | 'authorKind'>>,
    aiStatus?: ApiNote['aiStatus']
  ): ApiNote | null {
    const existing = this.getNote(noteId)
    if (!existing) return null
    const nextReplies = existing.replies.map((r) =>
      r.id === replyId ? { ...r, ...patch } : r
    )
    return this.upsertNote({
      id: noteId,
      replies: nextReplies,
      aiStatus: aiStatus ?? existing.aiStatus,
    })
  }

  deleteNote(id: string): boolean {
    const res = this.db.prepare('DELETE FROM api_notes WHERE id = ?').run(id)
    this.db
      .prepare('DELETE FROM note_links WHERE source_note_id = ? OR target_note_id = ?')
      .run(id, id)
    return res.changes > 0
  }

  listNoteLinks(): NoteLink[] {
    const rows = this.db.prepare('SELECT * FROM note_links ORDER BY created_at DESC').all()
    return rows.map((r) => this.rowToNoteLink(r))
  }

  upsertNoteLink(input: {
    id?: string
    sourceNoteId: string
    targetNoteId: string
    label?: string
    color?: string
    authorKind?: NoteAuthorKind
    authorName?: string
  }): NoteLink {
    const existingById = input.id
      ? this.db.prepare('SELECT * FROM note_links WHERE id = ?').get(input.id)
      : null
    const id = input.id || `nlink_${crypto.randomBytes(4).toString('hex')}`
    const now = this.now()
    if (!existingById) {
      this.db
        .prepare(
          `INSERT INTO note_links (
            id, source_note_id, target_note_id, label, color, author_kind, author_name, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.sourceNoteId,
          input.targetNoteId,
          input.label ?? 'relates to',
          input.color ?? '#1e293b',
          input.authorKind ?? 'human',
          input.authorName ?? 'human',
          now
        )
    } else {
      this.db
        .prepare('UPDATE note_links SET label = ?, color = ? WHERE id = ?')
        .run(
          input.label !== undefined ? input.label : String(existingById.label ?? ''),
          input.color !== undefined ? input.color : String(existingById.color ?? '#1e293b'),
          id
        )
    }
    const row = this.db.prepare('SELECT * FROM note_links WHERE id = ?').get(id)!
    return this.rowToNoteLink(row)
  }

  deleteNoteLink(id: string): boolean {
    const res = this.db.prepare('DELETE FROM note_links WHERE id = ?').run(id)
    return res.changes > 0
  }

  seedDemoWorkspace(): FullSnapshot {
    this.resetSession(true)

    const epMe = this.upsertEndpoint({
      method: 'GET',
      url: 'https://demo.local/iam/api/v1/users/me',
      service: 'iam-service',
      summary: 'Fetch current signed-in user profile & roles',
      description: 'Returns userId, email, role[], and tenantId from active JWT.',
      tags: ['auth', 'profile'],
      source: 'openapi',
      isNewOnCreate: false,
    }).endpoint

    const epRoles = this.upsertEndpoint({
      method: 'GET',
      url: 'https://demo.local/iam/api/v1/roles',
      service: 'iam-service',
      summary: 'List workspace role definitions & permissions',
      description: 'Used by frontend menu guard to hide admin routes.',
      tags: ['auth', 'rbac'],
      source: 'excel',
      isNewOnCreate: false,
    }).endpoint

    const epOrderGet = this.upsertEndpoint({
      method: 'GET',
      url: 'https://demo.local/order/api/v1/orders/101',
      service: 'order-service',
      summary: 'Retrieve order details by numeric ID',
      description: 'Check whether tenantId / ownerId matches the caller profile.',
      tags: ['orders', 'idor-review'],
      source: 'excel',
      isNewOnCreate: false,
    }).endpoint

    this.upsertEndpoint({
      method: 'POST',
      url: 'https://demo.local/order/api/v1/orders',
      service: 'order-service',
      summary: 'Create draft order',
      description: 'Requires approval before calling in Read-Only Safe mode.',
      tags: ['orders', 'write'],
      source: 'postman',
      isNewOnCreate: true,
    }).endpoint

    const epAudit = this.upsertEndpoint({
      method: 'GET',
      url: 'https://demo.local/portal-admin/api/v1/audit-logs',
      service: 'portal-admin',
      summary: 'Admin audit logs stream',
      description: 'Discovered passively inside frontend JS bundle.',
      tags: ['admin', 'audit'],
      source: 'js_passive',
      isNewOnCreate: true,
    }).endpoint

    this.updateEndpoint(epOrderGet.id, { pinState: 'focus', notes: 'Compare response hash between anon and user profiles.' })
    this.updateEndpoint(epAudit.id, { pinState: 'focus' })

    this.upsertEdge({
      sourceEndpointId: epMe.id,
      targetEndpointId: epOrderGet.id,
      kind: 'consumes_id_from',
      jsonPathSource: '$.data.userId',
      paramTarget: 'ownerId',
      note: 'User profile supplies expected order owner',
    })
    this.upsertEdge({
      sourceEndpointId: epRoles.id,
      targetEndpointId: epAudit.id,
      kind: 'derived_from',
      jsonPathSource: '$.data[].role',
      paramTarget: 'adminRole',
      note: 'Role definitions gate admin audit screen',
    })

    this.upsertAgent('opencode', {
      status: 'idle',
      currentEndpointId: epOrderGet.id,
      lastIntent: 'Compared user profile response with orders endpoint',
      incRequest: true,
    })
    this.upsertAgent('agy', {
      status: 'idle',
      currentEndpointId: epAudit.id,
      lastIntent: 'Found audit-logs route in JS bundle and added brainstorm note',
      incRequest: true,
    })

    const now = this.now()
    const tr1: TraceRecord = {
      id: 'tr_demo_01',
      endpointId: epMe.id,
      serviceName: 'iam-service',
      agentId: 'opencode',
      profileName: 'user',
      method: 'GET',
      url: epMe.sampleUrl,
      normalizedPath: epMe.normalizedPath,
      intent: 'Check baseline profile claims',
      parentTraceId: null,
      hypothesisId: null,
      derivedNote: null,
      requestHeaders: { Accept: 'application/json', Authorization: 'Bearer [REDACTED]' },
      requestBody: '',
      statusCode: 200,
      responseHeaders: { 'content-type': 'application/json' },
      responseBody: JSON.stringify({ data: { userId: 42, role: ['member'], tenantId: 'acme-demo' } }, null, 2),
      contentType: 'application/json',
      durationMs: 84,
      sizeBytes: 98,
      bodyHash: 'demo42ab',
      extractedRoutes: [],
      state: 'completed',
      errorMessage: null,
      createdAt: now,
    }
    const tr2: TraceRecord = {
      id: 'tr_demo_02',
      endpointId: epOrderGet.id,
      serviceName: 'order-service',
      agentId: 'opencode',
      profileName: 'user',
      method: 'GET',
      url: epOrderGet.sampleUrl,
      normalizedPath: epOrderGet.normalizedPath,
      intent: 'Inspect ownership fields on sample order 101',
      parentTraceId: tr1.id,
      hypothesisId: null,
      derivedNote: null,
      requestHeaders: { Accept: 'application/json', Authorization: 'Bearer [REDACTED]' },
      requestBody: '',
      statusCode: 200,
      responseHeaders: { 'content-type': 'application/json' },
      responseBody: JSON.stringify({ data: { orderId: 101, ownerId: 42, status: 'draft', total: 120000 } }, null, 2),
      contentType: 'application/json',
      durationMs: 112,
      sizeBytes: 114,
      bodyHash: 'demo101c',
      extractedRoutes: [],
      state: 'completed',
      errorMessage: null,
      createdAt: now,
    }
    const tr3: TraceRecord = {
      id: 'tr_demo_03',
      endpointId: epAudit.id,
      serviceName: 'portal-admin',
      agentId: 'agy',
      profileName: 'anon',
      method: 'GET',
      url: epAudit.sampleUrl,
      normalizedPath: epAudit.normalizedPath,
      intent: 'Verify unauthenticated status code on audit-logs',
      parentTraceId: null,
      hypothesisId: null,
      derivedNote: null,
      requestHeaders: { Accept: 'application/json' },
      requestBody: '',
      statusCode: 401,
      responseHeaders: { 'content-type': 'application/json' },
      responseBody: JSON.stringify({ error: 'Unauthorized' }, null, 2),
      contentType: 'application/json',
      durationMs: 65,
      sizeBytes: 30,
      bodyHash: 'demo401d',
      extractedRoutes: ['/portal-admin/api/v1/export-jobs', '/portal-admin/api/v1/settings'],
      state: 'completed',
      errorMessage: null,
      createdAt: now,
    }

    this.insertTrace(tr1)
    this.updateTrace(tr1)
    this.insertTrace(tr2)
    this.updateTrace(tr2)
    this.insertTrace(tr3)
    this.updateTrace(tr3)

    this.upsertHypothesis({
      id: 'hyp_demo_01',
      endpointId: epOrderGet.id,
      statement: 'Verify whether order-service checks tenantId/ownerId on sequential order IDs.',
      status: 'open',
      agentId: 'opencode',
    })

    const n1 = this.upsertNote({
      id: 'note_demo_1',
      endpointId: epMe.id,
      traceId: tr1.id,
      title: 'JWT Claims & Tenant',
      content: 'Endpoint /users/me returns userId=42 and tenantId="acme-demo". Good baseline for comparing other APIs!',
      color: 'sky',
      tags: ['auth', 'baseline'],
      authorKind: 'human',
      authorName: 'You',
      pinned: true,
      posX: 80,
      posY: 110,
    })

    const n2 = this.upsertNote({
      id: 'note_demo_2',
      endpointId: epOrderGet.id,
      traceId: tr2.id,
      title: 'Check ownerId consistency',
      content: 'Order #101 matches userId=42. Ask OpenCode to compare with a second test account before drawing conclusions.',
      color: 'yellow',
      tags: ['orders', 'todo'],
      authorKind: 'ai',
      authorName: 'opencode',
      pinned: false,
      posX: 430,
      posY: 90,
    })

    const n3 = this.upsertNote({
      id: 'note_demo_3',
      endpointId: epAudit.id,
      traceId: tr3.id,
      title: '2 hidden routes in JS!',
      content: 'Found /export-jobs and /settings inside the portal-admin response. Unauthenticated call returned 401 properly.',
      color: 'mint',
      tags: ['js-discovery', 'admin'],
      authorKind: 'ai',
      authorName: 'agy',
      pinned: true,
      posX: 430,
      posY: 360,
    })

    const n4 = this.upsertNote({
      id: 'note_demo_4',
      endpointId: null,
      traceId: null,
      title: 'Review Checklist (Free Note)',
      content: '1) Add user + admin profiles in Settings\n2) Re-check POST /orders with Approval Queue\n3) Export Markdown summary after review',
      color: 'pink',
      tags: ['checklist', 'brainstorm'],
      authorKind: 'human',
      authorName: 'You',
      pinned: true,
      posX: 790,
      posY: 220,
    })

    this.upsertNoteLink({
      id: 'nlink_demo_1',
      sourceNoteId: n1.id,
      targetNoteId: n2.id,
      label: 'supplies userId',
      color: '#0284c7',
      authorKind: 'ai',
      authorName: 'opencode',
    })
    this.upsertNoteLink({
      id: 'nlink_demo_2',
      sourceNoteId: n2.id,
      targetNoteId: n4.id,
      label: 'needs 2nd profile',
      color: '#db2777',
      authorKind: 'human',
      authorName: 'You',
    })
    this.upsertNoteLink({
      id: 'nlink_demo_3',
      sourceNoteId: n3.id,
      targetNoteId: n4.id,
      label: 'add to next check',
      color: '#059669',
      authorKind: 'ai',
      authorName: 'agy',
    })

    const cfg = this.getGovernance()
    cfg.requestsUsed = 3
    this.saveGovernance(cfg)

    return this.getFullSnapshot()
  }

  resetSession(clearAssets = false): void {
    this.db.exec('DELETE FROM traces; DELETE FROM hypotheses; DELETE FROM observations; DELETE FROM agents;')
    if (clearAssets) {
      this.db.exec('DELETE FROM endpoint_edges; DELETE FROM endpoints; DELETE FROM services; DELETE FROM note_links; DELETE FROM api_notes;')
    }
    const cfg = this.getGovernance()
    cfg.requestsUsed = 0
    cfg.allowedWriteMethodsInSession = []
    this.saveGovernance(cfg)
  }

  getFullSnapshot(redact?: boolean): FullSnapshot {
    const governance = this.getGovernance()
    const applyRedact = redact ?? governance.redactMode
    const endpoints = this.listEndpoints()
    const counts = new Map<string, { total: number; tested: number }>()
    for (const ep of endpoints) {
      const c = counts.get(ep.serviceId) ?? { total: 0, tested: 0 }
      c.total += 1
      if (Object.keys(ep.authMatrix).length > 0) c.tested += 1
      counts.set(ep.serviceId, c)
    }

    const services = this.db
      .prepare('SELECT * FROM services ORDER BY name ASC')
      .all()
      .map((r) => this.rowToService(r, counts))

    const edges: EndpointEdge[] = this.db
      .prepare('SELECT * FROM endpoint_edges ORDER BY created_at DESC')
      .all()
      .map((row) => ({
        id: String(row.id),
        sourceEndpointId: String(row.source_endpoint_id),
        targetEndpointId: String(row.target_endpoint_id),
        kind: String(row.kind) as EndpointEdge['kind'],
        jsonPathSource: String(row.json_path_source ?? ''),
        paramTarget: String(row.param_target ?? ''),
        note: String(row.note ?? ''),
        createdAt: String(row.created_at),
      }))

    const agents: AgentNode[] = this.db
      .prepare('SELECT * FROM agents ORDER BY last_active_at DESC')
      .all()
      .map((row) => ({
        id: String(row.id),
        name: String(row.name),
        color: String(row.color),
        status: String(row.status) as AgentStatus,
        currentEndpointId: row.current_endpoint_id ? String(row.current_endpoint_id) : null,
        lastIntent: String(row.last_intent ?? ''),
        requestCount: Number(row.request_count ?? 0),
        lastActiveAt: String(row.last_active_at),
      }))

    const hypotheses: HypothesisNode[] = this.db
      .prepare('SELECT * FROM hypotheses ORDER BY updated_at DESC')
      .all()
      .map((row) => ({
        id: String(row.id),
        endpointId: row.endpoint_id ? String(row.endpoint_id) : null,
        statement: String(row.statement),
        status: String(row.status) as HypothesisStatus,
        agentId: String(row.agent_id),
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
      }))

    const observations: ObservationNode[] = this.db
      .prepare('SELECT * FROM observations ORDER BY created_at DESC')
      .all()
      .map((row) => ({
        id: String(row.id),
        endpointId: String(row.endpoint_id),
        hypothesisId: row.hypothesis_id ? String(row.hypothesis_id) : null,
        title: String(row.title),
        severity: String(row.severity) as ObservationSeverity,
        summary: String(row.summary),
        traceIds: JSON.parse(String(row.trace_ids_json ?? '[]')) as string[],
        createdAt: String(row.created_at),
      }))

    const traces = this.listTraces(250, applyRedact)
    const profiles = this.listAuthProfilesPublic()
    const notes = this.listNotes()
    const noteLinks = this.listNoteLinks()

    return {
      services,
      endpoints,
      edges,
      agents,
      hypotheses,
      traces,
      observations,
      notes,
      noteLinks,
      profiles,
      governance,
      approvals: [],
    }
  }

  getCompactMapSummary(): CompactMapSummary {
    const snap = this.getFullSnapshot(true)
    const testedEndpoints = snap.endpoints.filter((e) => Object.keys(e.authMatrix).length > 0).length
    return {
      governance: {
        mode: snap.governance.mode,
        paused: snap.governance.paused,
        requestsUsed: snap.governance.requestsUsed,
        maxRequestsPerSession: snap.governance.maxRequestsPerSession,
        allowHosts: snap.governance.allowHosts,
      },
      totals: {
        services: snap.services.length,
        endpoints: snap.endpoints.length,
        testedEndpoints,
        traces: snap.traces.length,
        observations: snap.observations.length,
        openHypotheses: snap.hypotheses.filter((h) => h.status === 'open').length,
        notesCount: snap.notes.length,
        noteLinksCount: snap.noteLinks.length,
      },
      services: snap.services.map((s) => ({
        name: s.name,
        host: s.host,
        total: s.endpointCount,
        tested: s.testedCount,
      })),
      focusEndpoints: snap.endpoints
        .filter((e) => e.pinState === 'focus')
        .map((e) => ({ id: e.id, method: e.method, path: e.normalizedPath, service: e.serviceName })),
      untestedEndpoints: snap.endpoints
        .filter((e) => e.pinState !== 'out_of_scope' && Object.keys(e.authMatrix).length === 0)
        .slice(0, 25)
        .map((e) => ({
          id: e.id,
          method: e.method,
          path: e.normalizedPath,
          service: e.serviceName,
          summary: e.summary,
        })),
      openHypotheses: snap.hypotheses
        .filter((h) => h.status === 'open')
        .slice(0, 15)
        .map((h) => ({ id: h.id, endpointId: h.endpointId, statement: h.statement })),
      recentNotes: snap.notes.slice(0, 20).map((n) => ({
        id: n.id,
        endpointId: n.endpointId,
        title: n.title,
        content: n.content.slice(0, 280),
        authorKind: n.authorKind,
        authorName: n.authorName,
        color: n.color,
        tags: n.tags,
      })),
    }
  }
}
