import crypto from 'node:crypto'
import {
  extractRoutesFromJs,
  type HttpMethod,
  type SendRequestInput,
  type TraceRecord,
  type WsEvent,
} from '@apilens/shared'
import type { LensDatabase } from '../db/database.js'
import type { GovernanceEngine } from '../governance/engine.js'

const MAX_BODY_CAPTURE = 2 * 1024 * 1024 // 2MB

function hashBody(text: string): string {
  return crypto.createHash('sha1').update(text || '').digest('hex').slice(0, 12)
}

function shouldExtractJs(url: string, contentType: string): boolean {
  const ct = contentType.toLowerCase()
  return (
    ct.includes('javascript') ||
    ct.includes('ecmascript') ||
    ct.includes('text/html') ||
    /\.m?js(\?|$)/i.test(url)
  )
}

export class HttpDispatcher {
  constructor(
    private readonly db: LensDatabase,
    private readonly governance: GovernanceEngine,
    private readonly broadcast: (ev: WsEvent) => void,
    private readonly onMutated?: () => void
  ) {}

  private emitActivity(
    agentId: string,
    kind: 'request_start' | 'request_done' | 'approval',
    title: string,
    detail: string,
    status: 'running' | 'ok' | 'warn' | 'error',
    endpointId: string,
    traceId: string
  ): void {
    this.broadcast({
      type: 'activity:event',
      data: {
        id: `act_${crypto.randomBytes(4).toString('hex')}`,
        timestamp: new Date().toISOString(),
        agentId,
        kind,
        title,
        detail,
        endpointId,
        traceId,
        status,
      },
    })
  }

  async send(input: SendRequestInput): Promise<TraceRecord> {
    const method = (input.method || 'GET').toUpperCase() as HttpMethod
    const profileName = (input.profile || 'anon').trim() || 'anon'
    const agentId = (input.agentId || 'ai-agent').trim() || 'ai-agent'
    const traceId = `tr_${crypto.randomBytes(5).toString('hex')}`
    const createdAt = new Date().toISOString()

    // 1. Ensure endpoint exists on AssetGraph (auto-classifies newly discovered APIs!)
    const { endpoint, service, created } = this.db.upsertEndpoint({
      method,
      url: input.url,
      source: 'traffic',
      isNewOnCreate: true,
    })
    this.broadcast({ type: 'service:upserted', data: service })
    this.broadcast({ type: 'endpoint:upserted', data: endpoint })
    if (created) {
      this.broadcast({
        type: 'import:completed',
        data: { count: 1, source: 'traffic', endpoints: [endpoint] },
      })
    }

    // 2. Register/update live Agent Beacon
    const activeAgent = this.db.upsertAgent(agentId, {
      status: 'active',
      currentEndpointId: endpoint.id,
      lastIntent: input.intent || `${method} ${endpoint.normalizedPath}`,
      incRequest: true,
    })
    this.broadcast({ type: 'agent:updated', data: activeAgent })

    // 3. Initial trace record
    const trace: TraceRecord = {
      id: traceId,
      endpointId: endpoint.id,
      serviceName: endpoint.serviceName,
      agentId: activeAgent.id,
      profileName,
      method,
      url: input.url,
      normalizedPath: endpoint.normalizedPath,
      intent: input.intent || '',
      parentTraceId: input.parentTraceId ?? null,
      hypothesisId: input.hypothesisId ?? null,
      derivedNote: input.parentTraceId ? `Follows ${input.parentTraceId}` : null,
      requestHeaders: { ...(input.headers ?? {}) },
      requestBody: input.body ?? '',
      statusCode: 0,
      responseHeaders: {},
      responseBody: '',
      contentType: '',
      durationMs: 0,
      sizeBytes: 0,
      bodyHash: '',
      extractedRoutes: [],
      state: 'running',
      errorMessage: null,
      createdAt,
    }
    this.db.insertTrace(trace)

    // 4. Scope guard check
    const scopeCheck = this.governance.checkScope(method, input.url, endpoint)
    if (!scopeCheck.ok) {
      trace.state = 'blocked'
      trace.errorMessage = scopeCheck.reason
      this.db.updateTrace(trace)
      const idleAgent = this.db.upsertAgent(agentId, { status: 'blocked', currentEndpointId: endpoint.id })
      this.broadcast({ type: 'agent:updated', data: idleAgent })
      this.broadcast({ type: 'trace:completed', data: this.toBroadcastTrace(trace) })
      this.emitActivity(activeAgent.id, 'request_done', `Blocked: ${method} ${endpoint.normalizedPath}`, scopeCheck.reason, 'error', endpoint.id, trace.id)
      this.onMutated?.()
      return this.toBroadcastTrace(trace)
    }

    // 5. Optional Human-in-the-Loop approval gate
    if (scopeCheck.needsApprovalReason) {
      trace.state = 'pending_approval'
      this.db.updateTrace(trace)
      const waitingAgent = this.db.upsertAgent(agentId, {
        status: 'waiting_approval',
        currentEndpointId: endpoint.id,
        lastIntent: `Waiting approval: ${trace.intent}`,
      })
      this.broadcast({ type: 'agent:updated', data: waitingAgent })
      this.broadcast({ type: 'trace:started', data: this.toBroadcastTrace(trace) })
      this.emitActivity(activeAgent.id, 'approval', `Chờ duyệt: ${method} ${endpoint.normalizedPath}`, scopeCheck.needsApprovalReason, 'warn', endpoint.id, trace.id)

      const decision = await this.governance.requestApproval({
        traceId: trace.id,
        endpointId: endpoint.id,
        agentId: activeAgent.id,
        profileName,
        method,
        url: input.url,
        headers: trace.requestHeaders,
        body: trace.requestBody,
        intent: trace.intent,
        reason: scopeCheck.needsApprovalReason,
      })

      if (!decision.approved) {
        trace.state = 'rejected'
        trace.errorMessage = decision.reason || 'Rejected by operator'
        this.db.updateTrace(trace)
        const idleAgent = this.db.upsertAgent(agentId, { status: 'idle', currentEndpointId: null })
        this.broadcast({ type: 'agent:updated', data: idleAgent })
        this.broadcast({ type: 'trace:completed', data: this.toBroadcastTrace(trace) })
        return this.toBroadcastTrace(trace)
      }

      trace.state = 'running'
      this.db.updateTrace(trace)
      const resumedAgent = this.db.upsertAgent(agentId, {
        status: 'active',
        currentEndpointId: endpoint.id,
        lastIntent: trace.intent,
      })
      this.broadcast({ type: 'agent:updated', data: resumedAgent })
    }

    // 6. Broadcast trace:started for glowing live beam animation on Canvas
    this.broadcast({ type: 'trace:started', data: this.toBroadcastTrace(trace) })
    this.emitActivity(
      activeAgent.id,
      'request_start',
      `${method} ${endpoint.normalizedPath}`,
      trace.intent || input.url,
      'running',
      endpoint.id,
      trace.id
    )

    // 7. Inject Auth Profile headers (Vault keeps secrets out of LLM prompts)
    const finalHeaders = this.governance.injectProfileHeaders(profileName, trace.requestHeaders)
    trace.requestHeaders = finalHeaders
    const gov = this.db.incrementRequestsUsed()
    this.broadcast({ type: 'governance:updated', data: gov })

    // 8. Dispatch HTTP request via Node 22 fetch
    const startMs = performance.now()
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), input.timeoutMs ?? 20_000)

    try {
      const fetchInit: RequestInit = {
        method,
        headers: finalHeaders,
        signal: controller.signal,
        redirect: 'manual',
      }
      if (method !== 'GET' && method !== 'HEAD' && input.body !== undefined && input.body !== '') {
        fetchInit.body = input.body
      }

      const res = await fetch(input.url, fetchInit)
      const rawBuf = Buffer.from(await res.arrayBuffer())
      const truncated = rawBuf.length > MAX_BODY_CAPTURE ? rawBuf.subarray(0, MAX_BODY_CAPTURE) : rawBuf
      const bodyText = truncated.toString('utf-8')
      const resHeaders: Record<string, string> = {}
      res.headers.forEach((v, k) => {
        resHeaders[k] = v
      })
      const contentType = res.headers.get('content-type') || ''

      trace.statusCode = res.status
      trace.responseHeaders = resHeaders
      trace.responseBody = bodyText
      trace.contentType = contentType
      trace.sizeBytes = rawBuf.length
      trace.durationMs = Math.round(performance.now() - startMs)
      trace.bodyHash = hashBody(bodyText)
      trace.state = 'completed'

      if (shouldExtractJs(input.url, contentType)) {
        trace.extractedRoutes = extractRoutesFromJs(bodyText)
      }
    } catch (err) {
      trace.durationMs = Math.round(performance.now() - startMs)
      trace.state = 'error'
      trace.errorMessage = err instanceof Error ? err.message : String(err)
    } finally {
      clearTimeout(timeout)
    }

    this.db.updateTrace(trace)

    const updatedEndpoint = this.db.getEndpoint(endpoint.id)
    if (updatedEndpoint) {
      this.broadcast({ type: 'endpoint:upserted', data: updatedEndpoint })
    }
    const updatedService = this.db.ensureService(endpoint.serviceName, endpoint.host)
    this.broadcast({ type: 'service:upserted', data: updatedService })

    const idleAgent = this.db.upsertAgent(agentId, {
      status: 'idle',
      currentEndpointId: endpoint.id,
      lastIntent: trace.intent,
    })
    this.broadcast({ type: 'agent:updated', data: idleAgent })

    const outTrace = this.toBroadcastTrace(trace)
    this.broadcast({ type: 'trace:completed', data: outTrace })
    this.emitActivity(
      activeAgent.id,
      'request_done',
      `${outTrace.statusCode || outTrace.state} · ${method} ${endpoint.normalizedPath}`,
      `${outTrace.durationMs}ms · ${outTrace.sizeBytes}B · profile:${profileName}`,
      outTrace.state === 'completed' && outTrace.statusCode < 400 ? 'ok' : outTrace.statusCode < 500 && outTrace.state === 'completed' ? 'warn' : 'error',
      endpoint.id,
      outTrace.id
    )
    this.onMutated?.()
    return outTrace
  }

  private toBroadcastTrace(trace: TraceRecord): TraceRecord {
    const redact = this.db.getGovernance().redactMode
    return this.db.getTrace(trace.id, redact) ?? trace
  }
}
