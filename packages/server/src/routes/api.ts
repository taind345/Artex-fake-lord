import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import websocket from '@fastify/websocket'
import fastifyStatic from '@fastify/static'
import {
  computeResponseDiff,
  redactHeaders,
  redactText,
  type ActivityKind,
  type EndpointPriority,
  type HttpMethod,
  type NoteAuthorKind,
  type NoteColor,
  type ObservationSeverity,
  type PinState,
  type ReportSeverity,
  type ReportStatus,
  type SendRequestInput,
  type TraceRecord,
  type VulnStatus,
  type WsEvent,
} from '@apilens/shared'
import { LensDatabase } from '../db/database.js'
import { GovernanceEngine } from '../governance/engine.js'
import { HttpDispatcher } from '../dispatcher/httpSender.js'
import { parseImportInput, type ImportRequestInput } from '../importers/index.js'
import { PtyManager } from '../terminal/ptyManager.js'
import { ProjectSyncManager } from '../sync/projectSync.js'
import { GovernanceProxy } from '../proxy/governanceProxy.js'
import { OpenCodeBridge } from '../harness/opencodeBridge.js'
import { ReportManager } from '../reports/reportManager.js'
import { askAiOnNote, type AskTarget } from '../ai/noteAskRunner.js'
import { registerWorkspaceRoutes } from './workspace.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export async function startServer(port = Number(process.env.APILENS_PORT || 4310)) {
  const rootDir = path.resolve(__dirname, '../../../..')
  const dbPath = process.env.APILENS_DB || path.join(rootDir, 'data', 'apilens.sqlite')
  const startedAt = new Date().toISOString()
  const db = new LensDatabase(dbPath)

  const clients = new Set<{ send(data: string): void; readyState: number }>()
  const broadcast = (ev: WsEvent) => {
    const payload = JSON.stringify(ev)
    for (const c of clients) {
      if (c.readyState === 1) {
        try {
          c.send(payload)
        } catch {
          clients.delete(c)
        }
      }
    }
  }

  const emitActivity = (
    agentId: string,
    kind: ActivityKind,
    title: string,
    opts?: { detail?: string; endpointId?: string | null; traceId?: string | null; noteId?: string | null; status?: 'running' | 'ok' | 'warn' | 'error' }
  ) => {
    broadcast({
      type: 'activity:event',
      data: {
        id: `act_${crypto.randomBytes(4).toString('hex')}`,
        timestamp: new Date().toISOString(),
        agentId,
        kind,
        title,
        detail: opts?.detail,
        endpointId: opts?.endpointId ?? null,
        traceId: opts?.traceId ?? null,
        noteId: opts?.noteId ?? null,
        status: opts?.status ?? 'ok',
      },
    })
  }

  const projectSync = new ProjectSyncManager(db, broadcast)
  const governance = new GovernanceEngine(db, broadcast)
  const dispatcher = new HttpDispatcher(db, governance, broadcast, () => projectSync.scheduleExport())
  const governanceProxy = new GovernanceProxy(db, governance, broadcast, () => projectSync.scheduleExport())
  const opencodeBridge = new OpenCodeBridge(db, broadcast, () => governanceProxy.getUrl(), port)
  const ptyManager = new PtyManager()
  const reportManager = new ReportManager(
    () => projectSync.getStatus().dir,
    path.join(rootDir, 'data'),
    broadcast
  )

  // Start mandatory local Governance Proxy (:8888) and connect OpenCode v2 bridge
  void governanceProxy.start().then(() => {
    void opencodeBridge.refreshConnection()
  })

  // Auto-attach .apilens/ vault on startup (creates/loads just like Obsidian)
  const initialRoot = db.getWorkspace().currentRoot
  if (initialRoot && fs.existsSync(initialRoot) && fs.statSync(initialRoot).isDirectory()) {
    projectSync.attachRoot(initialRoot, { autoInit: true })
  }
  reportManager.reattach()
  // Automatically sync Access Matrix anomalies & vulnerability classifications on boot (0 AI tokens)
  try {
    db.rebuildAllAuthMatricesFromTraces()
    db.autoClassifyAllEndpoints(reportManager.listReports())
  } catch (err) {
    console.error('[API-Lens] boot auto-classify skipped:', err)
  }

  const app = Fastify({ logger: false, bodyLimit: 15 * 1024 * 1024 })
  await app.register(cors, { origin: true })
  await app.register(websocket)

  app.addHook('onClose', async () => {
    ptyManager.killAll()
    projectSync.close()
    reportManager.close()
    opencodeBridge.stop()
    governanceProxy.stop()
  })
  process.on('exit', () => {
    ptyManager.killAll()
    projectSync.close()
    reportManager.close()
    opencodeBridge.stop()
    governanceProxy.stop()
  })

  registerWorkspaceRoutes(
    app,
    db,
    ptyManager,
    projectSync,
    broadcast,
    port,
    () => governanceProxy.getUrl(),
    () => reportManager.reattach(),
    () => opencodeBridge.getAttachedSessionId()
  )

  // WebSocket live event stream
  app.get('/ws', { websocket: true }, (socket) => {
    clients.add(socket)
    const snap = db.getFullSnapshot()
    snap.approvals = governance.listApprovals()
    socket.send(JSON.stringify({ type: 'snapshot:init', data: snap } satisfies WsEvent))

    socket.on('close', () => {
      clients.delete(socket)
    })
    socket.on('error', () => {
      clients.delete(socket)
    })
  })

  app.get('/api/health', async () => ({
    ok: true,
    service: 'api-lens',
    port,
    startedAt,
    features: ['notes', 'workspace', 'terminals', 'project_sync', 'harness', 'proxy', 'classify', 'reports'],
    projectStore: projectSync.getStatus(),
    harness: opencodeBridge.getStatus(),
  }))

  app.get('/api/snapshot', async (req) => {
    const q = req.query as { redact?: string }
    const redact = q.redact !== undefined ? q.redact !== 'false' : undefined
    const snap = db.getFullSnapshot(redact)
    snap.approvals = governance.listApprovals()
    return snap
  })

  app.get('/api/map/summary', async () => db.getCompactMapSummary())

  app.get('/api/endpoints', async (req) => {
    const q = req.query as { service?: string }
    return { endpoints: db.listEndpoints(q.service) }
  })

  app.get('/api/endpoints/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const ep = db.getEndpoint(decodeURIComponent(id))
    if (!ep) return reply.code(404).send({ error: 'Endpoint not found' })
    const redact = db.getGovernance().redactMode
    const traces = db
      .listTraces(300, redact)
      .filter((t) => t.endpointId === ep.id)
    return { endpoint: ep, traces }
  })

  app.post('/api/endpoints', async (req) => {
    const body = req.body as {
      method: HttpMethod
      url: string
      service?: string
      summary?: string
      description?: string
      tags?: string[]
    }
    const res = db.upsertEndpoint({
      method: body.method || 'GET',
      url: body.url,
      service: body.service,
      summary: body.summary,
      description: body.description,
      tags: body.tags,
      source: 'manual',
      isNewOnCreate: true,
    })
    broadcast({ type: 'service:upserted', data: res.service })
    broadcast({ type: 'endpoint:upserted', data: res.endpoint })
    projectSync.scheduleExport()
    emitActivity('system', 'import', `Upsert API: ${res.endpoint.method} ${res.endpoint.normalizedPath}`, {
      endpointId: res.endpoint.id,
      status: 'ok',
    })
    return res.endpoint
  })

  app.patch('/api/endpoints/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = req.body as {
      pinState?: PinState
      category?: string
      priority?: EndpointPriority
      vulnStatus?: VulnStatus
      vulnType?: string
      notes?: string
      summary?: string
      tags?: string[]
      isNew?: boolean
      posX?: number | null
      posY?: number | null
    }
    const updated = db.updateEndpoint(decodeURIComponent(id), body)
    if (!updated) return reply.code(404).send({ error: 'Endpoint not found' })
    broadcast({ type: 'endpoint:upserted', data: updated })
    projectSync.scheduleExport()
    return updated
  })

  app.delete('/api/endpoints/:id', async (req) => {
    const { id } = req.params as { id: string }
    const decoded = decodeURIComponent(id)
    const ok = db.deleteEndpoint(decoded)
    if (ok) {
      broadcast({ type: 'endpoint:deleted', data: { id: decoded } })
      projectSync.scheduleExport()
    }
    return { deleted: ok }
  })

  // Endpoint Classification (Human + AI de-noising + 0-token evidence-based vuln detection)
  app.post('/api/endpoints/auto-classify', async () => {
    db.rebuildAllAuthMatricesFromTraces()
    const updated = db.autoClassifyAllEndpoints(reportManager.listReports())
    for (const ep of updated) broadcast({ type: 'endpoint:upserted', data: ep })
    const vulnCount = updated.filter((e) => e.vulnStatus !== 'none').length
    projectSync.scheduleExport()
    emitActivity(
      'system',
      'import',
      `Đã phân loại ${updated.length} API · phát hiện ${vulnCount} API có lỗ hổng`,
      { status: vulnCount > 0 ? 'warn' : 'ok' }
    )
    return { count: updated.length, vulnCount, endpoints: updated }
  })

  app.post('/api/endpoints/classify', async (req, reply) => {
    const body = req.body as {
      updates?: Array<{
        id?: string
        endpointId?: string
        category?: string
        priority?: EndpointPriority
        vulnStatus?: VulnStatus
        vulnType?: string
        tags?: string[]
      }>
    }
    const rawUpdates = Array.isArray(body?.updates) ? body.updates : []
    if (rawUpdates.length === 0) return reply.code(400).send({ error: 'updates array is required' })
    const normalized = rawUpdates
      .map((u) => ({
        id: String(u.id || u.endpointId || ''),
        category: u.category,
        priority: u.priority,
        vulnStatus: u.vulnStatus,
        vulnType: u.vulnType,
        tags: u.tags,
      }))
      .filter((u) => Boolean(u.id))
    const updated = db.bulkClassifyEndpoints(normalized)
    for (const ep of updated) broadcast({ type: 'endpoint:upserted', data: ep })
    projectSync.scheduleExport()
    emitActivity('ai', 'import', `Đã cập nhật phân loại ${updated.length} API`, { status: 'ok' })
    return { count: updated.length, endpoints: updated }
  })

  // Token-optimized SQLite Query API for AI agents
  app.post('/api/query', async (req, reply) => {
    const body = (req.body as {
      table?: 'endpoints' | 'notes' | 'traces' | 'findings' | 'hypotheses' | 'reports'
      service?: string
      category?: string
      priority?: string
      vulnOnly?: boolean
      vulnType?: string
      authorKind?: string
      search?: string
      limit?: number
    } | undefined) ?? {}
    const table = body.table || 'endpoints'
    if (table === 'reports') {
      const q = (body.search || '').trim().toLowerCase()
      const limit = Math.max(1, Math.min(100, Number(body.limit || 30)))
      const rows = reportManager.listReports().filter((r) => {
        if (q && !r.title.toLowerCase().includes(q) && !r.content.toLowerCase().includes(q)) return false
        return true
      })
      return {
        table: 'reports',
        totalMatched: rows.length,
        items: rows.slice(0, limit).map((r) => ({
          id: r.id,
          title: r.title,
          severity: r.severity,
          status: r.status,
          endpointId: r.endpointId,
          traceIds: r.traceIds,
          tags: r.tags,
          updatedAt: r.updatedAt,
        })),
      }
    }
    if (!['endpoints', 'notes', 'traces', 'findings', 'hypotheses'].includes(table)) {
      return reply.code(400).send({ error: 'Invalid table' })
    }
    return db.queryProjectDb({ ...body, table })
  })

  // OpenCode Direct AI Harness Routes
  app.get('/api/harness/status', async () => opencodeBridge.getStatus())
  app.post('/api/harness/reconnect', async () => opencodeBridge.refreshConnection())
  app.get('/api/harness/agents', async () => ({ agents: await opencodeBridge.listAgents() }))
  app.get('/api/harness/sessions', async () => ({ sessions: await opencodeBridge.listSessions() }))
  app.post('/api/harness/sessions', async (req, reply) => {
    try {
      const body = (req.body as { title?: string } | undefined) ?? {}
      const session = await opencodeBridge.createSession({
        title: body.title,
        directory: db.getWorkspace().currentRoot || undefined,
      })
      return session
    } catch (err) {
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })
  app.post('/api/harness/sessions/:id/attach', async (req, reply) => {
    const { id } = req.params as { id: string }
    try {
      const res = await opencodeBridge.attachSession(decodeURIComponent(id))
      return { ...res, status: opencodeBridge.getStatus() }
    } catch (err) {
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })
  app.get('/api/harness/sessions/:id/messages', async (req, reply) => {
    const { id } = req.params as { id: string }
    const q = req.query as { limit?: string }
    try {
      return { messages: await opencodeBridge.getMessages(decodeURIComponent(id), Number(q.limit || 50)) }
    } catch (err) {
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })
  app.post('/api/harness/sessions/:id/agent', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = req.body as { agent?: string }
    if (!body?.agent?.trim()) return reply.code(400).send({ error: 'agent is required' })
    try {
      await opencodeBridge.setSessionAgent(decodeURIComponent(id), body.agent.trim())
      return { ok: true, agent: body.agent.trim() }
    } catch (err) {
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })
  app.post('/api/harness/sessions/:id/prompt', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = req.body as { text?: string; files?: Array<{ uri: string; name?: string }> }
    const text = body?.text?.trim() || ''
    const files = Array.isArray(body?.files) ? body.files.filter((f) => Boolean(f?.uri)) : []
    if (!text && files.length === 0) return reply.code(400).send({ error: 'text or files is required' })
    try {
      await opencodeBridge.sendPrompt(decodeURIComponent(id), text, files)
      return { ok: true }
    } catch (err) {
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })
  app.post('/api/harness/sessions/:id/interrupt', async (req, reply) => {
    const { id } = req.params as { id: string }
    try {
      await opencodeBridge.interruptSession(decodeURIComponent(id))
      return { ok: true }
    } catch (err) {
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })
  app.get('/api/harness/permissions', async () => ({ permissions: await opencodeBridge.refreshPermissions() }))
  app.post('/api/harness/permissions/:sessionId/:requestId/reply', async (req, reply) => {
    const { sessionId, requestId } = req.params as { sessionId: string; requestId: string }
    const body = req.body as { decision?: 'once' | 'always' | 'reject'; message?: string }
    const decision = body?.decision === 'always' || body?.decision === 'reject' ? body.decision : 'once'
    try {
      await opencodeBridge.replyPermission(decodeURIComponent(sessionId), decodeURIComponent(requestId), decision, body?.message)
      return { ok: true }
    } catch (err) {
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })

  app.post('/api/edges', async (req) => {
    const body = req.body as {
      sourceEndpointId: string
      targetEndpointId: string
      kind?: 'consumes_id_from' | 'derived_from'
      jsonPathSource?: string
      paramTarget?: string
      note?: string
    }
    const edge = db.upsertEdge(body)
    broadcast({ type: 'edge:upserted', data: edge })
    return edge
  })

  app.post('/api/requests/send', async (req) => {
    const body = req.body as SendRequestInput
    const trace = await dispatcher.send(body)
    return trace
  })

  app.post('/api/import', async (req, reply) => {
    const body = req.body as ImportRequestInput & {
      endpoints?: Array<{
        method: HttpMethod
        url: string
        service?: string
        summary?: string
        description?: string
        tags?: string[]
      }>
    }
    try {
      let format = body.format === 'auto' || !body.format ? 'manual' : body.format
      let items
      if (Array.isArray(body.endpoints)) {
        items = body.endpoints.map((e) => ({ ...e, source: 'manual' as const }))
      } else {
        const parsed = parseImportInput(body)
        format = parsed.format
        items = parsed.items
      }
      const endpoints = db.bulkUpsertEndpoints(items, true)
      const services = db.getFullSnapshot().services
      for (const s of services) broadcast({ type: 'service:upserted', data: s })
      for (const ep of endpoints) broadcast({ type: 'endpoint:upserted', data: ep })
      broadcast({
        type: 'import:completed',
        data: { count: endpoints.length, source: format as any, endpoints },
      })
      projectSync.scheduleExport()
      emitActivity('system', 'import', `Import +${endpoints.length} API (${format})`, { status: 'ok' })
      return { count: endpoints.length, format, endpoints }
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })

  app.get('/api/traces', async (req) => {
    const q = req.query as { limit?: string; redact?: string }
    const redact = q.redact !== undefined ? q.redact !== 'false' : db.getGovernance().redactMode
    return { traces: db.listTraces(Number(q.limit || 250), redact) }
  })

  app.get('/api/traces/diff', async (req, reply) => {
    const q = req.query as { a?: string; b?: string }
    if (!q.a || !q.b) return reply.code(400).send({ error: 'Query params a and b are required' })
    const redact = db.getGovernance().redactMode
    const traceA = db.getTrace(q.a, redact)
    const traceB = db.getTrace(q.b, redact)
    if (!traceA || !traceB) return reply.code(404).send({ error: 'Trace not found' })
    return computeResponseDiff(traceA, traceB)
  })

  app.get('/api/traces/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const q = req.query as { redact?: string }
    const redact = q.redact !== undefined ? q.redact !== 'false' : db.getGovernance().redactMode
    const trace = db.getTrace(id, redact)
    if (!trace) return reply.code(404).send({ error: 'Trace not found' })
    return trace
  })

  app.post('/api/traces/:id/extract-routes', async (req, reply) => {
    const { id } = req.params as { id: string }
    const trace = db.getTrace(id, false)
    if (!trace) return reply.code(404).send({ error: 'Trace not found' })
    let origin = ''
    try {
      origin = new URL(trace.url).origin
    } catch {}
    const items = trace.extractedRoutes.map((route) => ({
      method: 'GET' as const,
      url: origin ? `${origin}${route}` : route,
      service: undefined,
      summary: `Discovered in ${trace.normalizedPath}`,
      source: 'js_passive' as const,
    }))
    const endpoints = db.bulkUpsertEndpoints(items, true)
    const services = db.getFullSnapshot().services
    for (const s of services) broadcast({ type: 'service:upserted', data: s })
    for (const ep of endpoints) broadcast({ type: 'endpoint:upserted', data: ep })
    return { added: endpoints.length, endpoints }
  })

  app.get('/api/governance', async () => db.getGovernance())

  app.put('/api/governance', async (req) => {
    const patch = req.body as Partial<ReturnType<typeof db.getGovernance>>
    const prev = db.getGovernance()
    const next = { ...prev, ...patch }
    db.saveGovernance(next)
    if (next.paused) governance.rejectAllPending('Paused by operator Kill Switch')
    if (next.autoApprove && !prev.autoApprove) {
      const httpApproved = governance.approveAllPending()
      void opencodeBridge.approveAllPendingPermissions().then((ocApproved) => {
        if (httpApproved + ocApproved > 0) {
          emitActivity('system', 'approval', `Auto-Approve bật: đã duyệt ${httpApproved} HTTP + ${ocApproved} OpenCode`, { status: 'ok' })
        }
      })
    }
    broadcast({ type: 'governance:updated', data: next })
    projectSync.scheduleExport()
    return next
  })

  app.get('/api/approvals', async () => ({ approvals: governance.listApprovals() }))

  app.post('/api/approvals/:id/decide', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = req.body as {
      decision: 'approve' | 'reject'
      reason?: string
      allowMethodInSession?: boolean
    }
    const ok = governance.decideApproval(id, body.decision, body)
    if (!ok) return reply.code(404).send({ error: 'Approval item not found or expired' })
    return { ok: true }
  })

  app.get('/api/profiles', async () => ({ profiles: db.listAuthProfilesPublic() }))

  app.post('/api/profiles', async (req) => {
    const body = req.body as {
      name: string
      label?: string
      headerName?: string
      authScheme?: 'Bearer' | 'Basic' | 'Cookie' | 'Custom' | 'None'
      secretValue?: string
      notes?: string
    }
    const profile = db.upsertAuthProfile(body)
    broadcast({ type: 'profiles:updated', data: db.listAuthProfilesPublic() })
    return profile
  })

  app.delete('/api/profiles/:name', async (req) => {
    const { name } = req.params as { name: string }
    const ok = db.deleteAuthProfile(name)
    broadcast({ type: 'profiles:updated', data: db.listAuthProfilesPublic() })
    return { deleted: ok }
  })

  app.post('/api/hypotheses', async (req) => {
    const body = req.body as {
      id?: string
      endpointId?: string | null
      statement: string
      status?: 'open' | 'confirmed' | 'rejected' | 'needs_review'
      agentId?: string
    }
    const hyp = db.upsertHypothesis(body)
    broadcast({ type: 'hypothesis:upserted', data: hyp })
    projectSync.scheduleExport()
    emitActivity(hyp.agentId, 'hypothesis', `Giả thuyết: ${hyp.statement.slice(0, 60)}`, { endpointId: hyp.endpointId, status: 'ok' })
    return hyp
  })

  app.patch('/api/hypotheses/:id', async (req) => {
    const { id } = req.params as { id: string }
    const body = req.body as {
      endpointId?: string | null
      statement?: string
      status?: 'open' | 'confirmed' | 'rejected' | 'needs_review'
    }
    const hyp = db.upsertHypothesis({ id, statement: body.statement ?? '', ...body })
    broadcast({ type: 'hypothesis:upserted', data: hyp })
    projectSync.scheduleExport()
    return hyp
  })

  app.post('/api/observations', async (req, reply) => {
    const body = req.body as {
      endpointId: string
      hypothesisId?: string | null
      title: string
      severity: ObservationSeverity
      summary: string
      traceIds: string[]
    }
    if (!Array.isArray(body.traceIds) || body.traceIds.length === 0) {
      return reply.code(400).send({ error: 'Observations must link at least one evidence traceId' })
    }
    const obs = db.createObservation(body)
    broadcast({ type: 'observation:created', data: obs })
    const flagged = db.syncEndpointVulnFromEvidence({
      endpointId: obs.endpointId,
      title: obs.title,
      summary: obs.summary,
      severity: obs.severity,
      confirmed: obs.severity !== 'info',
    })
    for (const ep of flagged) broadcast({ type: 'endpoint:upserted', data: ep })
    projectSync.scheduleExport()
    emitActivity('system', 'observation', `[${obs.severity.toUpperCase()}] ${obs.title}`, { endpointId: obs.endpointId, status: 'warn' })
    return obs
  })

  // Collaborative Sticky Notes & Brainstorm Links (Human + AI)
  app.get('/api/notes', async (req) => {
    const q = req.query as { endpointId?: string }
    const notes = db.listNotes(q.endpointId)
    const links = db.listNoteLinks()
    return { notes, links }
  })

  app.post('/api/notes', async (req) => {
    const body = req.body as {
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
    }
    const note = db.upsertNote(body)
    broadcast({ type: 'note:upserted', data: note })
    projectSync.scheduleExport()
    emitActivity(note.authorName || note.authorKind, 'note', `Note: ${note.title || '(untitled)'}`, {
      endpointId: note.endpointId,
      noteId: note.id,
      status: 'ok',
    })
    return note
  })

  app.patch('/api/notes/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const decoded = decodeURIComponent(id)
    if (!db.getNote(decoded)) {
      return reply.code(404).send({ error: 'Note not found' })
    }
    const body = req.body as {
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
    }
    const note = db.upsertNote({ id: decoded, ...body })
    broadcast({ type: 'note:upserted', data: note })
    projectSync.scheduleExport()
    return note
  })

  app.delete('/api/notes/:id', async (req) => {
    const { id } = req.params as { id: string }
    const decoded = decodeURIComponent(id)
    const deleted = db.deleteNote(decoded)
    if (deleted) {
      broadcast({ type: 'note:deleted', data: { id: decoded } })
      projectSync.scheduleExport()
    }
    return { deleted }
  })

  app.post('/api/notes/:id/ask', async (req, reply) => {
    const { id } = req.params as { id: string }
    const decoded = decodeURIComponent(id)
    const body = (req.body as { question?: string; target?: AskTarget; sessionId?: string } | undefined) ?? {}
    const question = (body.question || '').trim()
    if (!question) {
      return reply.code(400).send({ error: 'question is required' })
    }
    if (!db.getNote(decoded)) {
      return reply.code(404).send({ error: 'Note not found' })
    }
    const target: AskTarget =
      body.target === 'agy' || body.target === 'opencode' || body.target === 'terminal' ? body.target : 'btw'
    const updated = askAiOnNote({
      db,
      ptyManager,
      projectSync,
      opencodeBridge,
      broadcast,
      port,
      noteId: decoded,
      question,
      target,
      sessionId: body.sessionId,
    })
    return updated
  })

  app.post('/api/notes/:id/reply', async (req, reply) => {
    const { id } = req.params as { id: string }
    const decoded = decodeURIComponent(id)
    const existing = db.getNote(decoded)
    if (!existing) return reply.code(404).send({ error: 'Note not found' })
    const body = (req.body as {
      content?: string
      authorName?: string
      authorKind?: NoteAuthorKind
      role?: 'question' | 'answer'
    } | undefined) ?? {}
    const content = (body.content || '').trim()
    if (!content) return reply.code(400).send({ error: 'content is required' })

    const authorKind: NoteAuthorKind = body.authorKind === 'human' ? 'human' : 'ai'
    const authorName = body.authorName?.trim() || (authorKind === 'ai' ? 'ai' : 'You')
    const role = body.role === 'question' ? 'question' : 'answer'

    const pending = existing.replies.find((r) => r.status === 'pending' && r.role === 'answer')
    let note
    if (pending && role === 'answer') {
      note = db.updateNoteReply(
        decoded,
        pending.id,
        { authorKind, authorName, content, status: 'done' },
        'answered'
      )
    } else {
      note = db.appendNoteReply(
        decoded,
        { authorKind, authorName, role, content, status: 'done' },
        role === 'answer' ? 'answered' : existing.aiStatus
      )?.note
    }

    if (note) {
      broadcast({ type: 'note:upserted', data: note })
      emitActivity(authorName, 'note', `Phản hồi note: ${note.title || decoded}`, {
        detail: content.slice(0, 90),
        endpointId: note.endpointId,
        noteId: decoded,
        status: 'ok',
      })
      projectSync.scheduleExport()
    }
    return note
  })

  app.post('/api/note-links', async (req, reply) => {
    const body = req.body as {
      id?: string
      sourceNoteId: string
      targetNoteId: string
      label?: string
      color?: string
      authorKind?: NoteAuthorKind
      authorName?: string
    }
    if (!body.sourceNoteId || !body.targetNoteId) {
      return reply.code(400).send({ error: 'sourceNoteId and targetNoteId are required' })
    }
    const link = db.upsertNoteLink(body)
    broadcast({ type: 'note_link:upserted', data: link })
    projectSync.scheduleExport()
    emitActivity(link.authorName || link.authorKind, 'note_link', `Nối 2 note: "${link.label || 'relates to'}"`, {
      noteId: link.sourceNoteId,
      status: 'ok',
    })
    return link
  })

  app.patch('/api/note-links/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const decoded = decodeURIComponent(id)
    const existing = db.listNoteLinks().find((l) => l.id === decoded)
    if (!existing) return reply.code(404).send({ error: 'Note link not found' })
    const body = req.body as { label?: string; color?: string }
    const link = db.upsertNoteLink({
      id: decoded,
      sourceNoteId: existing.sourceNoteId,
      targetNoteId: existing.targetNoteId,
      label: body.label ?? existing.label,
      color: body.color ?? existing.color,
    })
    broadcast({ type: 'note_link:upserted', data: link })
    projectSync.scheduleExport()
    return link
  })

  app.delete('/api/note-links/:id', async (req) => {
    const { id } = req.params as { id: string }
    const decoded = decodeURIComponent(id)
    const deleted = db.deleteNoteLink(decoded)
    if (deleted) {
      broadcast({ type: 'note_link:deleted', data: { id: decoded } })
      projectSync.scheduleExport()
    }
    return { deleted }
  })

  app.post('/api/demo/seed', async () => {
    const snap = db.seedDemoWorkspace()
    snap.approvals = governance.listApprovals()
    broadcast({ type: 'session:reset', data: snap })
    projectSync.scheduleExport()
    emitActivity('system', 'import', 'Đã nạp Demo Workspace (5 APIs, 4 Notes, 3 Traces)', { status: 'ok' })
    return {
      ok: true,
      counts: {
        services: snap.services.length,
        endpoints: snap.endpoints.length,
        traces: snap.traces.length,
        notes: snap.notes.length,
        noteLinks: snap.noteLinks.length,
      },
    }
  })

  // Safe non-network live animation simulator to verify real-time AI Execution Flow UI
  app.post('/api/demo/simulate-flow', async () => {
    let eps = db.listEndpoints()
    if (eps.length < 2) {
      db.seedDemoWorkspace()
      broadcast({ type: 'session:reset', data: db.getFullSnapshot() })
      eps = db.listEndpoints()
    }
    const ep1 = eps[0]
    const ep2 = eps[1] || eps[0]
    const ep3 = eps[2] || ep1

    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
    const runId = crypto.randomBytes(3).toString('hex')

    void (async () => {
      try {
        const fireStep = async (
          agentId: string,
          ep: typeof ep1,
          profileName: string,
          statusCode: number,
          durationMs: number,
          stepNum: number,
          parentTraceId: string | null,
          intent: string
        ) => {
          const active = db.upsertAgent(agentId, {
            status: 'active',
            currentEndpointId: ep.id,
            lastIntent: intent,
            incRequest: true,
          })
          broadcast({ type: 'agent:updated', data: active })
          const tr: TraceRecord = {
            id: `tr_sim_${runId}_${stepNum}`,
            endpointId: ep.id,
            serviceName: ep.serviceName,
            agentId,
            profileName,
            method: ep.method,
            url: ep.sampleUrl,
            normalizedPath: ep.normalizedPath,
            intent,
            parentTraceId,
            hypothesisId: null,
            derivedNote: parentTraceId ? `Follows ${parentTraceId}` : null,
            requestHeaders: { Accept: 'application/json' },
            requestBody: '',
            statusCode: 0,
            responseHeaders: {},
            responseBody: '',
            contentType: 'application/json',
            durationMs: 0,
            sizeBytes: 0,
            bodyHash: '',
            extractedRoutes: [],
            state: 'running',
            errorMessage: null,
            createdAt: new Date().toISOString(),
          }
          db.insertTrace(tr)
          broadcast({ type: 'trace:started', data: tr })
          emitActivity(agentId, 'request_start', `${ep.method} ${ep.normalizedPath}`, {
            detail: `Live beam (${stepNum}/3) · profile:${profileName}`,
            endpointId: ep.id,
            traceId: tr.id,
            status: 'running',
          })

          await sleep(950)
          tr.statusCode = statusCode
          tr.durationMs = durationMs
          tr.sizeBytes = statusCode === 200 ? 148 : 52
          tr.bodyHash = `sim${runId}${stepNum}`
          tr.responseBody = JSON.stringify({ simulated: true, endpoint: ep.normalizedPath, statusCode }, null, 2)
          tr.state = 'completed'
          db.updateTrace(tr)
          broadcast({ type: 'trace:completed', data: tr })
          broadcast({ type: 'agent:updated', data: db.upsertAgent(agentId, { status: 'idle', currentEndpointId: ep.id }) })
          emitActivity(agentId, 'request_done', `${statusCode} · ${ep.method} ${ep.normalizedPath}`, {
            detail: `${durationMs}ms · ${tr.sizeBytes}B · profile:${profileName}`,
            endpointId: ep.id,
            traceId: tr.id,
            status: statusCode < 400 ? 'ok' : 'warn',
          })
          return tr
        }

        const tr1 = await fireStep('agy', ep1, 'user', 200, 92, 1, null, `Inspect ${ep1.normalizedPath}`)
        await sleep(500)
        const tr2 = await fireStep('opencode', ep2, 'anon', 403, 64, 2, tr1.id, `Verify anon boundary on ${ep2.normalizedPath}`)
        await sleep(500)
        const tr3 = await fireStep('agy', ep3, 'user', 200, 118, 3, tr2.id, `Cross-check ${ep3.normalizedPath}`)
        await sleep(450)

        const simNote = db.upsertNote({
          id: `note_sim_${runId}`,
          endpointId: ep2.id,
          traceId: tr3.id,
          title: `Live Flow OK (${runId})`,
          content: `AGY → ${ep1.normalizedPath} (200) → OpenCode → ${ep2.normalizedPath} (403) → AGY → ${ep3.normalizedPath} (200).`,
          color: 'mint',
          tags: ['live-flow', 'verified'],
          authorKind: 'ai',
          authorName: 'agy',
        })
        broadcast({ type: 'note:upserted', data: simNote })
        emitActivity('agy', 'note', `Note: ${simNote.title}`, {
          detail: 'Đã tạo sticky note & tự ghi vào .apilens/notes/',
          endpointId: ep2.id,
          noteId: simNote.id,
          status: 'ok',
        })

        const existingNote = db.listNotes().find((n) => n.id !== simNote.id)
        if (existingNote) {
          const link = db.upsertNoteLink({
            sourceNoteId: simNote.id,
            targetNoteId: existingNote.id,
            label: 'verified flow',
            color: '#059669',
            authorKind: 'ai',
            authorName: 'agy',
          })
          broadcast({ type: 'note_link:upserted', data: link })
        }
        projectSync.scheduleExport()
      } catch (err) {
        console.error('[simulate-flow]', err)
      }
    })()

    return { ok: true, runId }
  })

  app.get('/api/export/markdown', async (_req, reply) => {
    const snap = db.getFullSnapshot(true)
    const lines: string[] = [
      '# API-Lens Report',
      '',
      `- **Generated:** ${new Date().toISOString()}`,
      `- **Services:** ${snap.services.length}`,
      `- **Endpoints:** ${snap.endpoints.length}`,
      `- **Traces:** ${snap.traces.length}`,
      `- **Observations:** ${snap.observations.length}`,
      '',
      '## Access Matrix',
      '',
    ]
    const profileNames = Array.from(
      new Set(snap.endpoints.flatMap((e) => Object.keys(e.authMatrix)))
    ).sort()
    if (profileNames.length > 0) {
      lines.push(`| Service | Method | Path | ${profileNames.join(' | ')} |`)
      lines.push(`| --- | --- | --- | ${profileNames.map(() => '---').join(' | ')} |`)
      for (const ep of snap.endpoints) {
        const cols = profileNames.map((p) => (ep.authMatrix[p] ? `\`${ep.authMatrix[p].status}\`` : '—'))
        lines.push(`| ${ep.serviceName} | ${ep.method} | \`${ep.normalizedPath}\` | ${cols.join(' | ')} |`)
      }
    } else {
      lines.push('_No traces recorded yet._')
    }

    lines.push('', '## Observations', '')
    if (snap.observations.length === 0) {
      lines.push('_No observations recorded yet._')
    } else {
      for (const obs of snap.observations) {
        lines.push(`### [${obs.severity.toUpperCase()}] ${obs.title}`)
        lines.push(`- **Endpoint:** \`${obs.endpointId}\``)
        lines.push(`- **Evidence Traces:** ${obs.traceIds.map((t) => `\`${t}\``).join(', ')}`)
        lines.push('', obs.summary, '')
      }
    }

    lines.push('', '## Brainstorm Notes & Connections', '')
    if (snap.notes.length === 0) {
      lines.push('_No notes recorded yet._')
    } else {
      for (const n of snap.notes) {
        const who = n.authorKind === 'ai' ? `AI (${n.authorName})` : `Human (${n.authorName})`
        lines.push(`### ${n.title || 'Untitled Note'} (${who})`)
        if (n.endpointId) lines.push(`- **API:** \`${n.endpointId}\``)
        if (n.tags.length > 0) lines.push(`- **Tags:** ${n.tags.join(', ')}`)
        lines.push('', n.content, '')
      }
      if (snap.noteLinks.length > 0) {
        lines.push('### Note Connections')
        for (const l of snap.noteLinks) {
          lines.push(`- \`${l.sourceNoteId}\` --[${l.label || 'relates to'}]--> \`${l.targetNoteId}\``)
        }
        lines.push('')
      }
    }

    reply.header('Content-Type', 'text/markdown; charset=utf-8')
    reply.header('Content-Disposition', 'attachment; filename="api-lens-report.md"')
    return lines.join('\n')
  })

  app.get('/api/export/http', async (_req, reply) => {
    const snap = db.getFullSnapshot(true)
    const chunks: string[] = []
    for (const tr of snap.traces.filter((t) => t.state === 'completed').slice(0, 100)) {
      const headers = redactHeaders(tr.requestHeaders, true)
      const hLines = Object.entries(headers).map(([k, v]) => {
        if (k.toLowerCase() === 'authorization') {
          return `${k}: Bearer <${tr.profileName.toUpperCase()}_TOKEN>`
        }
        return `${k}: ${v}`
      })
      chunks.push(
        [
          `### [${tr.id}] ${tr.intent || tr.normalizedPath} (agent=${tr.agentId}, profile=${tr.profileName}, status=${tr.statusCode})`,
          `${tr.method} ${tr.url}`,
          ...hLines,
          ...(tr.requestBody ? ['', redactText(tr.requestBody, true)] : []),
          '',
        ].join('\n')
      )
    }
    reply.header('Content-Type', 'text/plain; charset=utf-8')
    reply.header('Content-Disposition', 'attachment; filename="api-lens-traces.http"')
    return chunks.join('\n')
  })

  app.post('/api/session/reset', async (req) => {
    const body = (req.body as { clearAssets?: boolean } | undefined) ?? {}
    governance.rejectAllPending('Session reset by operator')
    db.resetSession(Boolean(body.clearAssets))
    const snap = db.getFullSnapshot()
    snap.approvals = []
    broadcast({ type: 'session:reset', data: snap })
    return { ok: true }
  })

  // Simple HTTP JSON-RPC MCP endpoint for HTTP-capable agents
  app.post('/mcp', async (req) => {
    const msg = req.body as { jsonrpc?: string; id?: unknown; method?: string; params?: any }
    if (msg.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: 'api-lens', version: '1.0.0' },
        },
      }
    }
    if (msg.method === 'resources/list') {
      return {
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          resources: [
            { uri: 'apilens://map/summary', name: 'API Map Summary', mimeType: 'application/json' },
            { uri: 'apilens://map/endpoints', name: 'All Endpoints', mimeType: 'application/json' },
            { uri: 'apilens://notes', name: 'Brainstorm Notes & Links', mimeType: 'application/json' },
            { uri: 'apilens://session/current', name: 'Current Session', mimeType: 'application/json' },
            { uri: 'apilens://profiles', name: 'Auth Profiles', mimeType: 'application/json' },
          ],
        },
      }
    }
    if (msg.method === 'resources/read') {
      const uri = String(msg.params?.uri || '')
      let payload: unknown = {}
      if (uri === 'apilens://map/summary') payload = db.getCompactMapSummary()
      else if (uri === 'apilens://map/endpoints') payload = db.listEndpoints()
      else if (uri === 'apilens://notes') payload = { notes: db.listNotes(), links: db.listNoteLinks() }
      else if (uri === 'apilens://session/current') payload = db.getGovernance()
      else if (uri === 'apilens://profiles') payload = db.listAuthProfilesPublic()
      return {
        jsonrpc: '2.0',
        id: msg.id,
        result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(payload, null, 2) }] },
      }
    }
    return {
      jsonrpc: '2.0',
      id: msg.id,
      error: { code: -32601, message: `Use stdio MCP (npm run mcp) or REST API for method: ${msg.method}` },
    }
  })

  // --- Markdown Reports & Image Assets ---
  app.get('/api/reports', async () => ({
    reports: reportManager.listReports(),
    dir: reportManager.getReportsDir(),
  }))

  app.post('/api/reports/assets', async (req, reply) => {
    const body = (req.body as { dataBase64?: string; mimeType?: string; fileName?: string } | undefined) ?? {}
    if (!body.dataBase64) return reply.code(400).send({ error: 'dataBase64 is required' })
    try {
      const saved = reportManager.saveAsset({
        dataBase64: body.dataBase64,
        mimeType: body.mimeType,
        fileName: body.fileName,
      })
      return saved
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })

  app.get('/api/reports/assets/:filename', async (req, reply) => {
    const { filename } = req.params as { filename: string }
    const resolved = reportManager.resolveAssetPath(decodeURIComponent(filename))
    if (!resolved) return reply.code(404).send({ error: 'Asset not found' })
    const buf = fs.readFileSync(resolved.filePath)
    reply.header('Content-Type', resolved.contentType)
    reply.header('Cache-Control', 'public, max-age=3600')
    return reply.send(buf)
  })

  app.get('/api/reports/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const doc = reportManager.getReport(decodeURIComponent(id))
    if (!doc) return reply.code(404).send({ error: 'Report not found' })
    return doc
  })

  app.post('/api/reports', async (req) => {
    const body = (req.body as {
      id?: string
      title?: string
      severity?: ReportSeverity
      status?: ReportStatus
      endpointId?: string | null
      traceIds?: string[]
      tags?: string[]
      authorKind?: NoteAuthorKind
      authorName?: string
      content?: string
    } | undefined) ?? {}
    const doc = reportManager.upsertReport(body)
    const flagged = db.syncEndpointVulnFromEvidence({
      endpointId: doc.endpointId,
      title: doc.title,
      summary: `${doc.tags.join(' ')}\n${doc.content}`,
      severity: doc.severity,
      confirmed: doc.status === 'confirmed' || doc.status === 'fixed' || ['critical', 'high', 'medium', 'low'].includes(doc.severity),
    })
    for (const ep of flagged) broadcast({ type: 'endpoint:upserted', data: ep })
    if (flagged.length > 0) projectSync.scheduleExport()
    emitActivity(doc.authorName || doc.authorKind, 'report', `Lưu report [${doc.severity.toUpperCase()}]: ${doc.title}`, {
      endpointId: doc.endpointId,
      status: doc.severity === 'critical' || doc.severity === 'high' ? 'warn' : 'ok',
    })
    return doc
  })

  app.patch('/api/reports/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = (req.body as {
      title?: string
      severity?: ReportSeverity
      status?: ReportStatus
      endpointId?: string | null
      traceIds?: string[]
      tags?: string[]
      authorKind?: NoteAuthorKind
      authorName?: string
      content?: string
    } | undefined) ?? {}
    const doc = reportManager.patchReport(decodeURIComponent(id), body)
    if (!doc) return reply.code(404).send({ error: 'Report not found' })
    const flagged = db.syncEndpointVulnFromEvidence({
      endpointId: doc.endpointId,
      title: doc.title,
      summary: `${doc.tags.join(' ')}\n${doc.content}`,
      severity: doc.severity,
      confirmed: doc.status === 'confirmed' || doc.status === 'fixed' || ['critical', 'high', 'medium', 'low'].includes(doc.severity),
    })
    for (const ep of flagged) broadcast({ type: 'endpoint:upserted', data: ep })
    if (flagged.length > 0) projectSync.scheduleExport()
    emitActivity(doc.authorName || doc.authorKind, 'report', `Cập nhật report [${doc.severity.toUpperCase()}]: ${doc.title}`, {
      endpointId: doc.endpointId,
      status: doc.severity === 'critical' || doc.severity === 'high' ? 'warn' : 'ok',
    })
    return doc
  })

  app.delete('/api/reports/:id', async (req) => {
    const { id } = req.params as { id: string }
    const deleted = reportManager.deleteReport(decodeURIComponent(id))
    return { deleted }
  })

  // Serve built web console if available
  const webDist = path.join(rootDir, 'packages', 'web', 'dist')
  if (fs.existsSync(webDist)) {
    await app.register(fastifyStatic, {
      root: webDist,
      prefix: '/',
      cacheControl: false,
      setHeaders(res, filePath) {
        if (path.basename(filePath) === 'index.html') {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
        } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        }
      },
    })
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/ws')) {
        return reply.code(404).send({ error: 'Not found' })
      }
      reply.header('Cache-Control', 'no-store, no-cache, must-revalidate')
      return reply.sendFile('index.html')
    })
  }

  await app.listen({ port, host: '127.0.0.1' })
  console.log(`[API-Lens] Server listening at http://127.0.0.1:${port}`)
  console.log(`[API-Lens] SQLite Dual-Graph DB: ${dbPath}`)
  return app
}
