import http from 'node:http'
import net from 'node:net'
import crypto from 'node:crypto'
import { sanitizeSlug, type HttpMethod, type TraceRecord, type WsEvent } from '@apilens/shared'
import type { LensDatabase } from '../db/database.js'
import type { GovernanceEngine } from '../governance/engine.js'

const MAX_BODY_CAPTURE = 512 * 1024
const INTERNAL_INFRA_HOST_RE = /(^|\.)(opencode\.ai|anthropic\.com|openai\.com|deepseek\.com|googleapis\.com|sentry\.io)$/i

function isInternalInfraHost(host: string): boolean {
  const h = (host || '').toLowerCase().trim()
  return !h || h === '127.0.0.1' || h === 'localhost' || h === '::1' || INTERNAL_INFRA_HOST_RE.test(h)
}

function hashBody(text: string): string {
  return crypto.createHash('sha1').update(text || '').digest('hex').slice(0, 12)
}

export class GovernanceProxy {
  private server: http.Server | null = null
  private port: number | null = null
  private active = false

  constructor(
    private readonly db: LensDatabase,
    private readonly governance: GovernanceEngine,
    private readonly broadcast: (ev: WsEvent) => void,
    private readonly onMutated?: () => void
  ) {}

  getUrl(): string | null {
    return this.active && this.port ? `http://127.0.0.1:${this.port}` : null
  }

  isActive(): boolean {
    return this.active
  }

  private emitActivity(
    agentId: string,
    kind: 'request_start' | 'request_done',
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

  async start(preferredPort = Number(process.env.APILENS_PROXY_PORT || 8888)): Promise<string | null> {
    if (this.server && this.active) return this.getUrl()

    const srv = http.createServer((req, res) => {
      void this.handleHttpForward(req, res)
    })

    srv.on('connect', (req, clientSocket, head) => {
      this.handleConnect(req, clientSocket as net.Socket, head)
    })

    const tryListen = (port: number) =>
      new Promise<number>((resolve, reject) => {
        const onErr = (err: Error) => {
          srv.off('listening', onOk)
          reject(err)
        }
        const onOk = () => {
          srv.off('error', onErr)
          const addr = srv.address()
          resolve(typeof addr === 'object' && addr ? addr.port : port)
        }
        srv.once('error', onErr)
        srv.once('listening', onOk)
        srv.listen(port, '127.0.0.1')
      })

    try {
      let boundPort: number
      try {
        boundPort = await tryListen(preferredPort)
      } catch {
        boundPort = await tryListen(0)
      }
      this.server = srv
      this.port = boundPort
      this.active = true
      console.log(`[API-Lens] Governance Proxy listening at http://127.0.0.1:${boundPort}`)
      return this.getUrl()
    } catch (err) {
      console.error('[API-Lens] Governance Proxy failed to start:', err)
      return null
    }
  }

  stop(): void {
    this.active = false
    if (this.server) {
      try { this.server.close() } catch {}
      this.server = null
    }
  }

  private inferProfileName(headers: Record<string, string>): string {
    const lower: Record<string, string> = {}
    for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v
    const explicit = lower['x-apilens-profile']?.trim()
    if (explicit) return sanitizeSlug(explicit) || explicit

    const auth = lower['authorization']?.trim() || ''
    const cookie = lower['cookie']?.trim() || ''
    if (!auth && !cookie) return 'anon'

    const rawToken = auth.replace(/^Bearer\s+/i, '').trim()
    try {
      const profiles = this.db.listAuthProfilesWithSecrets()
      for (const p of profiles) {
        if (!p.secretValue) continue
        if (rawToken && p.secretValue === rawToken) return p.name
        if (auth && auth === `${p.authScheme} ${p.secretValue}`) return p.name
        if (cookie && cookie.includes(p.secretValue)) return p.name
      }
    } catch {}

    if (rawToken && rawToken.split('.').length === 3) {
      try {
        const part = rawToken.split('.')[1]
        const payload = JSON.parse(Buffer.from(part, 'base64url').toString('utf-8')) as Record<string, unknown>
        const who = payload.preferred_username || payload.username || payload.sub || payload.email
        if (typeof who === 'string' && who.trim()) {
          return sanitizeSlug(who.split('@')[0]) || 'proxy-auth'
        }
      } catch {}
    }

    return 'proxy-auth'
  }

  private async handleHttpForward(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const rawUrl = req.url || ''
    if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'API-Lens Governance Proxy expects absolute URL' }))
      return
    }

    let parsedHost = ''
    try { parsedHost = new URL(rawUrl).hostname } catch {}

    const method = (req.method || 'GET').toUpperCase() as HttpMethod
    const agentId = String(req.headers['x-apilens-agent'] || 'opencode-proxy')
    const traceId = `tr_px_${crypto.randomBytes(4).toString('hex')}`

    // Read incoming request body
    const reqChunks: Buffer[] = []
    for await (const chunk of req) reqChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    const reqBuf = Buffer.concat(reqChunks)
    const reqBody = reqBuf.length > MAX_BODY_CAPTURE ? reqBuf.subarray(0, MAX_BODY_CAPTURE).toString('utf-8') : reqBuf.toString('utf-8')

    const cleanHeaders: Record<string, string> = {}
    for (const [k, v] of Object.entries(req.headers)) {
      if (!k || k.toLowerCase().startsWith('proxy-') || k.toLowerCase() === 'host') continue
      cleanHeaders[k] = Array.isArray(v) ? v.join(', ') : String(v ?? '')
    }

    // Transparent pass-through for internal LLM/localhost traffic so it doesn't pollute Canvas/Matrix
    if (isInternalInfraHost(parsedHost)) {
      try {
        const targetUrl = new URL(rawUrl)
        const upReq = http.request(
          {
            hostname: targetUrl.hostname,
            port: targetUrl.port || 80,
            path: targetUrl.pathname + targetUrl.search,
            method,
            headers: { ...cleanHeaders, host: targetUrl.host },
            timeout: 20_000,
          },
          (upRes) => {
            res.writeHead(upRes.statusCode || 502, upRes.headers)
            upRes.pipe(res)
          }
        )
        upReq.on('error', (err) => {
          if (!res.headersSent) {
            res.writeHead(502, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ error: err.message }))
          }
        })
        if (reqBuf.length > 0) upReq.write(reqBuf)
        upReq.end()
      } catch (err) {
        if (!res.headersSent) {
          res.writeHead(500, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
        }
      }
      return
    }

    const profileName = this.inferProfileName(cleanHeaders)

    const { endpoint, service } = this.db.upsertEndpoint({
      method,
      url: rawUrl,
      source: 'traffic',
      isNewOnCreate: true,
    })
    this.broadcast({ type: 'service:upserted', data: service })
    this.broadcast({ type: 'endpoint:upserted', data: endpoint })

    const activeAgent = this.db.upsertAgent(agentId, {
      status: 'active',
      currentEndpointId: endpoint.id,
      lastIntent: `Proxy ${method} ${endpoint.normalizedPath}`,
      incRequest: true,
    })
    this.broadcast({ type: 'agent:updated', data: activeAgent })

    const trace: TraceRecord = {
      id: traceId,
      endpointId: endpoint.id,
      serviceName: endpoint.serviceName,
      agentId: activeAgent.id,
      profileName,
      method,
      url: rawUrl,
      normalizedPath: endpoint.normalizedPath,
      intent: `Intercepted via Governance Proxy`,
      parentTraceId: null,
      hypothesisId: null,
      derivedNote: null,
      requestHeaders: cleanHeaders,
      requestBody: reqBody,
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
      createdAt: new Date().toISOString(),
    }
    this.db.insertTrace(trace)

    const scopeCheck = this.governance.checkScope(method, rawUrl, endpoint)
    if (!scopeCheck.ok) {
      trace.state = 'blocked'
      trace.statusCode = 403
      trace.errorMessage = scopeCheck.reason
      this.db.updateTrace(trace)
      this.broadcast({ type: 'agent:updated', data: this.db.upsertAgent(agentId, { status: 'blocked', currentEndpointId: endpoint.id }) })
      this.broadcast({ type: 'trace:completed', data: this.db.getTrace(trace.id, true) ?? trace })
      this.emitActivity(activeAgent.id, 'request_done', `BLOCKED ${method} ${endpoint.normalizedPath}`, scopeCheck.reason, 'error', endpoint.id, trace.id)
      this.onMutated?.()

      res.writeHead(403, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ blockedBy: 'api-lens-governance-proxy', reason: scopeCheck.reason }))
      return
    }

    this.broadcast({ type: 'trace:started', data: this.db.getTrace(trace.id, true) ?? trace })
    this.emitActivity(activeAgent.id, 'request_start', `${method} ${endpoint.normalizedPath}`, 'Via Governance Proxy :8888', 'running', endpoint.id, trace.id)

    const gov = this.db.incrementRequestsUsed()
    this.broadcast({ type: 'governance:updated', data: gov })

    const startMs = performance.now()
    try {
      const targetUrl = new URL(rawUrl)
      const upReq = http.request(
        {
          hostname: targetUrl.hostname,
          port: targetUrl.port || 80,
          path: targetUrl.pathname + targetUrl.search,
          method,
          headers: { ...cleanHeaders, host: targetUrl.host },
          timeout: 20_000,
        },
        (upRes) => {
          const resChunks: Buffer[] = []
          upRes.on('data', (c: Buffer) => resChunks.push(c))
          upRes.on('end', () => {
            const fullBuf = Buffer.concat(resChunks)
            const bodyText = (fullBuf.length > MAX_BODY_CAPTURE ? fullBuf.subarray(0, MAX_BODY_CAPTURE) : fullBuf).toString('utf-8')
            const resHdrs: Record<string, string> = {}
            for (const [k, v] of Object.entries(upRes.headers)) {
              if (v !== undefined) resHdrs[k] = Array.isArray(v) ? v.join(', ') : String(v)
            }
            trace.statusCode = upRes.statusCode || 0
            trace.responseHeaders = resHdrs
            trace.responseBody = bodyText
            trace.contentType = String(upRes.headers['content-type'] || '')
            trace.durationMs = Math.round(performance.now() - startMs)
            trace.sizeBytes = fullBuf.length
            trace.bodyHash = hashBody(bodyText)
            trace.state = 'completed'
            this.db.updateTrace(trace)

            const updatedEp = this.db.getEndpoint(endpoint.id)
            if (updatedEp) this.broadcast({ type: 'endpoint:upserted', data: updatedEp })
            this.broadcast({ type: 'agent:updated', data: this.db.upsertAgent(agentId, { status: 'idle', currentEndpointId: endpoint.id }) })
            const redacted = this.db.getTrace(trace.id, true) ?? trace
            this.broadcast({ type: 'trace:completed', data: redacted })
            this.emitActivity(
              activeAgent.id,
              'request_done',
              `${trace.statusCode} · ${method} ${endpoint.normalizedPath}`,
              `${trace.durationMs}ms · ${trace.sizeBytes}B · proxy`,
              trace.statusCode < 400 ? 'ok' : trace.statusCode < 500 ? 'warn' : 'error',
              endpoint.id,
              trace.id
            )
            this.onMutated?.()

            res.writeHead(upRes.statusCode || 502, upRes.headers)
            res.end(fullBuf)
          })
        }
      )
      upReq.on('error', (err) => {
        trace.state = 'error'
        trace.durationMs = Math.round(performance.now() - startMs)
        trace.errorMessage = err.message
        this.db.updateTrace(trace)
        this.broadcast({ type: 'agent:updated', data: this.db.upsertAgent(agentId, { status: 'idle', currentEndpointId: endpoint.id }) })
        this.broadcast({ type: 'trace:completed', data: this.db.getTrace(trace.id, true) ?? trace })
        this.emitActivity(activeAgent.id, 'request_done', `ERR · ${method} ${endpoint.normalizedPath}`, err.message, 'error', endpoint.id, trace.id)
        if (!res.headersSent) {
          res.writeHead(502, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: err.message }))
        }
      })
      if (reqBuf.length > 0) upReq.write(reqBuf)
      upReq.end()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: msg }))
      }
    }
  }

  private handleConnect(req: http.IncomingMessage, clientSocket: net.Socket, head: Buffer): void {
    const rawTarget = req.url || ''
    const [host, portStr] = rawTarget.split(':')
    const targetPort = Number(portStr) || 443

    // Transparent pass-through for internal LLM/localhost HTTPS tunnels (do NOT pollute Canvas/History/Matrix)
    if (isInternalInfraHost(host)) {
      const upstream = net.connect(targetPort, host, () => {
        clientSocket.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: API-Lens\r\n\r\n')
        if (head.length > 0) upstream.write(head)
        upstream.pipe(clientSocket)
        clientSocket.pipe(upstream)
      })
      upstream.on('error', () => {
        try { clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n') } catch {}
        clientSocket.destroy()
      })
      clientSocket.on('error', () => upstream.destroy())
      return
    }

    const fullUrl = `https://${host}${targetPort === 443 ? '' : `:${targetPort}`}/`
    const agentId = 'opencode-proxy'
    const traceId = `tr_ct_${crypto.randomBytes(4).toString('hex')}`

    const { endpoint, service } = this.db.upsertEndpoint({
      method: 'OPTIONS',
      url: fullUrl,
      service: host || 'https-tunnel',
      summary: `HTTPS CONNECT tunnel (${host}:${targetPort})`,
      source: 'traffic',
      isNewOnCreate: true,
    })
    this.broadcast({ type: 'service:upserted', data: service })
    this.broadcast({ type: 'endpoint:upserted', data: endpoint })

    const scopeCheck = this.governance.checkScope('GET', fullUrl, endpoint)
    if (!scopeCheck.ok) {
      this.emitActivity(agentId, 'request_done', `BLOCKED CONNECT ${host}:${targetPort}`, scopeCheck.reason, 'error', endpoint.id, traceId)
      clientSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
      clientSocket.destroy()
      return
    }

    const startMs = performance.now()
    const trace: TraceRecord = {
      id: traceId,
      endpointId: endpoint.id,
      serviceName: endpoint.serviceName,
      agentId,
      profileName: 'tunnel',
      method: 'OPTIONS',
      url: fullUrl,
      normalizedPath: `CONNECT ${host}:${targetPort}`,
      intent: 'HTTPS tunnel via Governance Proxy',
      parentTraceId: null,
      hypothesisId: null,
      derivedNote: null,
      requestHeaders: {},
      requestBody: '',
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
      createdAt: new Date().toISOString(),
    }
    this.db.insertTrace(trace)
    this.broadcast({ type: 'agent:updated', data: this.db.upsertAgent(agentId, { status: 'active', currentEndpointId: endpoint.id, lastIntent: `CONNECT ${host}:${targetPort}`, incRequest: true }) })
    this.broadcast({ type: 'trace:started', data: trace })
    this.emitActivity(agentId, 'request_start', `CONNECT ${host}:${targetPort}`, 'HTTPS tunnel (pass-through)', 'running', endpoint.id, traceId)

    const upstream = net.connect(targetPort, host, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: API-Lens\r\n\r\n')
      if (head.length > 0) upstream.write(head)
      upstream.pipe(clientSocket)
      clientSocket.pipe(upstream)

      trace.statusCode = 200
      trace.durationMs = Math.round(performance.now() - startMs)
      trace.state = 'completed'
      this.db.updateTrace(trace)
      this.broadcast({ type: 'agent:updated', data: this.db.upsertAgent(agentId, { status: 'idle', currentEndpointId: endpoint.id }) })
      this.broadcast({ type: 'trace:completed', data: trace })
      this.onMutated?.()
    })

    upstream.on('error', (err) => {
      trace.state = 'error'
      trace.errorMessage = err.message
      this.db.updateTrace(trace)
      this.broadcast({ type: 'trace:completed', data: trace })
      try { clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n') } catch {}
      clientSocket.destroy()
    })
    clientSocket.on('error', () => {
      upstream.destroy()
    })
  }
}
