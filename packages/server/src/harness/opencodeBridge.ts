import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execSync } from 'node:child_process'
import type {
  HarnessStatus,
  OpenCodeAgentInfo,
  OpenCodeMessageBlock,
  OpenCodeMessageItem,
  OpenCodePermissionRequest,
  OpenCodeSessionInfo,
  WsEvent,
} from '@apilens/shared'
import type { LensDatabase } from '../db/database.js'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function readServiceAuthHeader(): string | null {
  try {
    const cfgPath = path.join(os.homedir(), '.config', 'opencode', 'service.json')
    if (!fs.existsSync(cfgPath)) return null
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as { password?: string }
    if (!cfg?.password) return null
    return 'Basic ' + Buffer.from(`opencode:${cfg.password}`).toString('base64')
  } catch {
    return null
  }
}

function discoverServiceUrl(): string | null {
  try {
    const out = execSync('opencode service status', {
      encoding: 'utf-8',
      timeout: 3500,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    const line = out.split(/\r?\n/).find((l) => l.startsWith('http://') || l.startsWith('https://'))
    return line ? line.replace(/\/+$/, '') : null
  } catch {
    return null
  }
}

export class OpenCodeBridge {
  private baseUrl: string | null = null
  private authHeader: string | null = null
  private connected = false
  private attachedSessionId: string | null = null
  private sseAbort: AbortController | null = null
  private pendingPermissions: OpenCodePermissionRequest[] = []
  private closing = false

  constructor(
    private readonly db: LensDatabase,
    private readonly broadcast: (ev: WsEvent) => void,
    private readonly getProxyUrl: () => string | null,
    private readonly apiPort: number
  ) {}

  getAttachedSessionId(): string | null {
    return this.attachedSessionId
  }

  getStatus(): HarnessStatus {
    const proxyUrl = this.getProxyUrl()
    return {
      opencodeConnected: this.connected,
      opencodeUrl: this.baseUrl,
      attachedSessionId: this.attachedSessionId,
      proxyActive: Boolean(proxyUrl),
      proxyUrl,
      pendingPermissionsCount: this.pendingPermissions.length,
    }
  }

  private broadcastStatus(): void {
    this.broadcast({ type: 'harness:status', data: this.getStatus() })
  }

  private emitActivity(
    title: string,
    detail: string,
    status: 'running' | 'ok' | 'warn' | 'error'
  ): void {
    this.broadcast({
      type: 'activity:event',
      data: {
        id: `act_${crypto.randomBytes(4).toString('hex')}`,
        timestamp: new Date().toISOString(),
        agentId: 'opencode',
        kind: 'note',
        title,
        detail,
        status,
      },
    })
  }

  private async ocFetch(apiPath: string, init?: RequestInit): Promise<Response> {
    if (!this.baseUrl) throw new Error('OpenCode local server not discovered')
    const headers: Record<string, string> = {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...(this.authHeader ? { Authorization: this.authHeader } : {}),
      ...(init?.headers as Record<string, string> | undefined),
    }
    return fetch(`${this.baseUrl}${apiPath}`, { ...init, headers })
  }

  async refreshConnection(): Promise<HarnessStatus> {
    this.baseUrl = process.env.OPENCODE_URL || discoverServiceUrl()
    this.authHeader = readServiceAuthHeader()

    if (!this.baseUrl) {
      this.connected = false
      this.broadcastStatus()
      return this.getStatus()
    }

    try {
      const r = await this.ocFetch('/api/session', { signal: AbortSignal.timeout(3000) })
      this.connected = r.ok
      if (this.connected) {
        this.startSseLoop()
        void this.refreshPermissions()
      }
    } catch {
      this.connected = false
    }
    this.broadcastStatus()
    return this.getStatus()
  }

  stop(): void {
    this.closing = true
    if (this.sseAbort) {
      try { this.sseAbort.abort() } catch {}
      this.sseAbort = null
    }
  }

  private startSseLoop(): void {
    if (this.sseAbort || this.closing || !this.baseUrl) return
    const ctrl = new AbortController()
    this.sseAbort = ctrl

    void (async () => {
      try {
        const res = await this.ocFetch('/api/event', {
          headers: { Accept: 'text/event-stream' },
          signal: ctrl.signal,
        })
        if (!res.ok || !res.body) {
          throw new Error(`SSE HTTP ${res.status}`)
        }
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buf = ''

        while (!this.closing) {
          const { value, done } = await reader.read()
          if (done) break
          buf += decoder.decode(value, { stream: true })
          const blocks = buf.split(/\r?\n\r?\n/)
          buf = blocks.pop() ?? ''
          for (const block of blocks) {
            const dataLines = block
              .split(/\r?\n/)
              .filter((l) => l.startsWith('data:'))
              .map((l) => l.slice(5).trim())
            if (dataLines.length === 0) continue
            const raw = dataLines.join('\n')
            try {
              const ev = JSON.parse(raw) as Record<string, any>
              this.handleSseEvent(ev)
            } catch {}
          }
        }
      } catch {
        // reconnect shortly if not closing
      } finally {
        this.sseAbort = null
        if (!this.closing && this.connected) {
          setTimeout(() => this.startSseLoop(), 2500)
        }
      }
    })()
  }

  private handleSseEvent(ev: Record<string, any>): void {
    const type = String(ev.type || ev.event || '')
    const payload = ev.properties || ev.data || ev
    const sessionId = String(
      payload?.sessionID ||
        payload?.sessionId ||
        payload?.info?.sessionID ||
        payload?.part?.sessionID ||
        payload?.message?.sessionID ||
        this.attachedSessionId ||
        ''
    )

    if (type.includes('permission')) {
      const permId = String(payload?.id || payload?.requestID || '')
      if (this.db.getGovernance().autoApprove && sessionId && permId) {
        void this.replyPermission(sessionId, permId, 'once').catch(() => {})
        this.emitActivity(
          'Auto-Approve OpenCode permission',
          String(payload?.title || payload?.permission || permId),
          'ok'
        )
        return
      }
      void this.refreshPermissions()
      this.emitActivity('OpenCode xin quyền thực thi', String(payload?.title || payload?.permission || type), 'warn')
      return
    }

    if (type.includes('message') || type.includes('part') || type.includes('tool') || type.includes('session')) {
      if (sessionId) {
        this.broadcast({ type: 'opencode:message', data: { sessionId } })
      }
      if (type.includes('tool') || payload?.part?.type === 'tool') {
        const toolName = String(payload?.part?.name || payload?.name || 'tool')
        const status = String(payload?.part?.state?.status || payload?.status || '')
        this.broadcast({
          type: 'agent:updated',
          data: this.db.upsertAgent('opencode', {
            status: status === 'completed' ? 'idle' : 'active',
            lastIntent: `Tool: ${toolName}`,
          }),
        })
        this.emitActivity(`OpenCode tool: ${toolName}`, status || type, status === 'error' ? 'error' : 'running')
      }
    }
  }

  async listAgents(): Promise<OpenCodeAgentInfo[]> {
    if (!this.connected) await this.refreshConnection()
    if (!this.connected) return []
    const r = await this.ocFetch('/api/agent')
    if (!r.ok) return []
    const json = (await r.json()) as { data?: any[] } | any[]
    const arr = Array.isArray(json) ? json : (Array.isArray(json.data) ? json.data : [])
    return arr
      .filter((a: any) => !a.hidden && (a.mode === 'primary' || a.mode === 'all' || !a.mode))
      .map((a: any) => ({
        id: String(a.id),
        name: String(a.name || a.id),
        description: a.description ? String(a.description) : undefined,
        mode: a.mode ? String(a.mode) : undefined,
        hidden: Boolean(a.hidden),
        color: a.color ? String(a.color) : undefined,
      }))
  }

  async setSessionAgent(sessionId: string, agent: string): Promise<void> {
    if (!this.connected) await this.refreshConnection()
    if (!this.connected) throw new Error('OpenCode local server is not running')
    const r = await this.ocFetch(`/api/session/${encodeURIComponent(sessionId)}/agent`, {
      method: 'POST',
      body: JSON.stringify({ agent }),
    })
    if (!r.ok) {
      throw new Error(`setSessionAgent failed (${r.status}): ${await r.text()}`)
    }
    this.emitActivity(`Đã chuyển agent sang "${agent}"`, `session=${sessionId.slice(0, 12)}`, 'ok')
  }

  async listSessions(): Promise<OpenCodeSessionInfo[]> {
    if (!this.connected) await this.refreshConnection()
    if (!this.connected) return []
    const r = await this.ocFetch('/api/session')
    if (!r.ok) throw new Error(`OpenCode listSessions HTTP ${r.status}`)
    const json = (await r.json()) as { data?: any[] }
    const arr = Array.isArray(json.data) ? json.data : (Array.isArray(json) ? json : [])
    return arr.map((s: any) => ({
      id: String(s.id),
      title: String(s.title || s.id),
      agent: s.agent ? String(s.agent) : undefined,
      modelId: s.model?.id ? String(s.model.id) : undefined,
      providerId: s.model?.providerID ? String(s.model.providerID) : undefined,
      createdAt: s.time?.created ? new Date(s.time.created).toISOString() : undefined,
      updatedAt: s.time?.updated ? new Date(s.time.updated).toISOString() : undefined,
      attached: s.id === this.attachedSessionId,
    }))
  }

  async createSession(opts?: { title?: string; directory?: string }): Promise<OpenCodeSessionInfo> {
    if (!this.connected) await this.refreshConnection()
    if (!this.connected) throw new Error('OpenCode local server is not running')
    const body: Record<string, unknown> = {
      title: opts?.title || 'API-Lens Harness Session',
    }
    if (opts?.directory) {
      body.location = { directory: opts.directory }
    }
    const r = await this.ocFetch('/api/session', {
      method: 'POST',
      body: JSON.stringify(body),
    })
    const text = await r.text()
    if (!r.ok) throw new Error(`createSession failed (${r.status}): ${text}`)
    const parsed = JSON.parse(text) as any
    const s = parsed.data || parsed
    const info: OpenCodeSessionInfo = {
      id: String(s.id),
      title: String(s.title || s.id),
      agent: s.agent ? String(s.agent) : undefined,
      modelId: s.model?.id ? String(s.model.id) : undefined,
      providerId: s.model?.providerID ? String(s.model.providerID) : undefined,
      attached: true,
    }
    await this.attachSession(info.id)
    return info
  }

  async attachSession(sessionId: string): Promise<{ ok: boolean; envInjected: boolean; rulesInjected: boolean }> {
    this.attachedSessionId = sessionId
    const proxyUrl = this.getProxyUrl()
    const apiUrl = `http://127.0.0.1:${this.apiPort}`
    let envInjected = false
    let rulesInjected = false

    // 1. Inject mandatory Governance Proxy & API-Lens URL into OpenCode session environment
    try {
      const vars: Record<string, string> = {
        APILENS_URL: apiUrl,
        APILENS_AGENT: 'opencode',
        NO_PROXY: '127.0.0.1,localhost',
      }
      if (proxyUrl) {
        vars.HTTP_PROXY = proxyUrl
        vars.HTTPS_PROXY = proxyUrl
        vars.http_proxy = proxyUrl
        vars.https_proxy = proxyUrl
      }
      const envRes = await this.ocFetch(`/api/session/${encodeURIComponent(sessionId)}/environment`, {
        method: 'PUT',
        body: JSON.stringify({ variables: vars }),
      })
      envInjected = envRes.ok
    } catch {}

    // 2. Inject mandatory API-Lens Harness rules + .apilens/ summary into OpenCode session instructions
    try {
      const root = this.db.getWorkspace().currentRoot
      const summary = this.db.getCompactMapSummary()
      const instructions = [
        'API-LENS FIRST / AUTO-SYNC PROTOCOL (MANDATORY — DO NOT WAIT FOR USER REMINDER).',
        `API-Lens URL: ${apiUrl}`,
        ...(proxyUrl ? [`Governance Proxy (injected): ${proxyUrl} — HTTP/HTTPS traffic routes through API-Lens automatically.`] : []),
        ...(root ? [`Active Project Vault: ${root}\\.apilens\\ (endpoints/, notes/, findings/, traces/, reports/).`] : []),
        `Current Map Totals: ${summary.totals.endpoints} endpoints, ${summary.totals.notesCount} notes, ${summary.totals.traces} traces.`,
        'Auto-follow rules: (1) Always query project state via `query_project_db` first (low-token SQLite filter, never dump full lists). (2) Proactively update API-Lens AS YOU WORK without waiting to be asked: classify endpoints (`classify_endpoints` with `category`, `priority`, `vulnStatus: none|suspected|confirmed`, `vulnType`), pin notable findings/clues via `take_note` (`agentId="opencode"`), and create/update Markdown reports via `upsert_report` (attaching real `traceIds`). (3) Route checks via `send_request` with clear `intent`. (4) Never leak raw secrets/tokens.',
      ].join('\n')

      const instRes = await this.ocFetch(
        `/api/experimental/session/${encodeURIComponent(sessionId)}/instructions/entries/apilens-harness`,
        {
          method: 'PUT',
          body: JSON.stringify({ value: instructions }),
        }
      )
      rulesInjected = instRes.ok
    } catch {}

    this.broadcastStatus()
    this.emitActivity(
      `Đã gắn Harness vào session ${sessionId.slice(0, 12)}…`,
      `env:${envInjected ? 'OK' : 'skip'} · rules:${rulesInjected ? 'OK' : 'skip'} · proxy:${proxyUrl || 'off'}`,
      'ok'
    )
    return { ok: true, envInjected, rulesInjected }
  }

  async getMessages(sessionId: string, limit = 50): Promise<OpenCodeMessageItem[]> {
    if (!this.connected) return []
    const r = await this.ocFetch(`/api/session/${encodeURIComponent(sessionId)}/message?limit=${limit}`)
    if (!r.ok) throw new Error(`getMessages HTTP ${r.status}`)
    const json = (await r.json()) as any
    const rawArr: any[] = Array.isArray(json) ? json : (Array.isArray(json.data) ? json.data : [])
    const normalized = rawArr.map((m) => this.normalizeMessage(m))
    // OpenCode v2 returns newest-first (DESC); sort oldest -> newest so chat reads top-to-bottom
    const hasAllTimes = normalized.length > 0 && normalized.every((m) => m.createdAt && !Number.isNaN(Date.parse(m.createdAt)))
    if (hasAllTimes) {
      normalized.sort((a, b) => Date.parse(a.createdAt!) - Date.parse(b.createdAt!))
    } else {
      normalized.reverse()
    }
    return normalized
  }

  private normalizeMessage(m: any): OpenCodeMessageItem {
    const role: OpenCodeMessageItem['role'] =
      m.type === 'user' || m.role === 'user'
        ? 'user'
        : m.type === 'system' || m.role === 'system'
        ? 'system'
        : 'assistant'

    const blocks: OpenCodeMessageBlock[] = []
    if (Array.isArray(m.content)) {
      for (const c of m.content) {
        if (c.type === 'text') {
          blocks.push({ type: 'text', text: String(c.text ?? '') })
        } else if (c.type === 'reasoning') {
          blocks.push({ type: 'reasoning', text: String(c.text ?? '') })
        } else if (
          c.type === 'file' ||
          c.type === 'image' ||
          (typeof c.mime === 'string' && c.mime.startsWith('image/'))
        ) {
          const mime = typeof c.mime === 'string' ? c.mime : 'image/png'
          const url =
            typeof c.data === 'string' && c.data
              ? `data:${mime};base64,${c.data}`
              : typeof c.uri === 'string'
              ? c.uri
              : typeof c.url === 'string'
              ? c.url
              : undefined
          if (url && (mime.startsWith('image/') || url.startsWith('data:image/'))) {
            blocks.push({
              type: 'image',
              name: c.name ? String(c.name) : undefined,
              mime,
              url,
            })
          } else {
            blocks.push({
              type: 'text',
              text: `[Tệp đính kèm: ${c.name || c.uri || 'file'}]`,
            })
          }
        } else if (c.type === 'tool') {
          const st = c.state || {}
          blocks.push({
            type: 'tool',
            id: c.id ? String(c.id) : undefined,
            name: String(c.name || 'tool'),
            status: String(st.status || 'running'),
            input: st.input,
            output: typeof st.output === 'string' ? st.output.slice(0, 1200) : (st.output ? JSON.stringify(st.output).slice(0, 1200) : undefined),
            error: typeof st.error === 'string' ? st.error : undefined,
          })
        }
      }
    } else if (typeof m.content === 'string') {
      blocks.push({ type: 'text', text: m.content })
    } else if (typeof m.text === 'string') {
      blocks.push({ type: 'text', text: m.text })
    }

    return {
      id: String(m.id || crypto.randomBytes(4).toString('hex')),
      role,
      createdAt: m.time?.created ? new Date(m.time.created).toISOString() : undefined,
      blocks,
    }
  }

  async sendPrompt(
    sessionId: string,
    text: string,
    files?: Array<{ uri: string; name?: string }>
  ): Promise<void> {
    if (this.attachedSessionId !== sessionId) {
      await this.attachSession(sessionId)
    }
    const attachments = (files ?? [])
      .filter((f) => Boolean(f?.uri))
      .map((f, idx) => ({
        uri: f.uri,
        name: f.name || `image-${idx + 1}.png`,
        source: { type: 'inline' as const },
      }))
    const payload: Record<string, unknown> = {
      text: text || (attachments.length > 0 ? 'Phân tích ảnh đính kèm.' : ''),
    }
    if (attachments.length > 0) {
      payload.files = attachments
    }
    const r = await this.ocFetch(`/api/session/${encodeURIComponent(sessionId)}/prompt`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
    if (!r.ok) {
      const err = await r.text()
      throw new Error(`sendPrompt failed (${r.status}): ${err}`)
    }
    this.broadcast({ type: 'opencode:message', data: { sessionId } })
    this.emitActivity(
      'Đã gửi prompt tới OpenCode',
      (text || `[${attachments.length} ảnh]`).slice(0, 90),
      'running'
    )
  }

  async interruptSession(sessionId: string): Promise<void> {
    const r = await this.ocFetch(`/api/session/${encodeURIComponent(sessionId)}/interrupt`, {
      method: 'POST',
      body: '{}',
    })
    if (!r.ok) throw new Error(`interrupt failed (${r.status})`)
    this.emitActivity('Đã dừng OpenCode session', sessionId.slice(0, 14), 'warn')
  }

  /**
   * True /btw side-question: forks the attached OpenCode session so it inherits
   * full conversation context WITHOUT polluting the main chat thread, asks the
   * concise question, reads the reply, and deletes the temporary fork!
   */
  async askBtw(sessionId: string, prompt: string): Promise<string> {
    if (!this.connected) await this.refreshConnection()
    if (!this.connected) throw new Error('OpenCode local server is not connected')

    const forkRes = await this.ocFetch(`/api/session/${encodeURIComponent(sessionId)}/fork`, {
      method: 'POST',
      body: JSON.stringify({}),
    })
    const forkText = await forkRes.text()
    if (!forkRes.ok) {
      throw new Error(`fork failed (${forkRes.status}): ${forkText}`)
    }
    const forkJson = JSON.parse(forkText) as any
    const forkId = String(forkJson.data?.id || forkJson.id || '')
    if (!forkId) throw new Error('Fork did not return a session ID')

    try {
      const beforeMsgs = await this.getMessages(forkId, 5)
      const beforeIds = new Set(beforeMsgs.map((m) => m.id))

      const pr = await this.ocFetch(`/api/session/${encodeURIComponent(forkId)}/prompt`, {
        method: 'POST',
        body: JSON.stringify({ text: prompt }),
      })
      if (!pr.ok) throw new Error(`btw prompt failed (${pr.status}): ${await pr.text()}`)

      // Poll up to 90s for assistant text response
      const deadline = Date.now() + 90_000
      let lastText = ''
      let stableTicks = 0
      while (Date.now() < deadline) {
        await sleep(1200)
        const msgs = await this.getMessages(forkId, 12)
        const newAssistant = msgs.filter((m) => m.role === 'assistant' && !beforeIds.has(m.id))
        const combined = newAssistant
          .flatMap((m) => m.blocks)
          .filter((b) => b.type === 'text' && b.text)
          .map((b) => b.text!.trim())
          .join('\n')
          .trim()

        if (combined) {
          if (combined === lastText) {
            stableTicks += 1
            if (stableTicks >= 2) return combined
          } else {
            lastText = combined
            stableTicks = 0
          }
        }
      }
      if (lastText) return lastText
      throw new Error('Timeout chờ phản hồi /btw từ OpenCode session')
    } finally {
      // Clean up temporary fork so user's session list stays clean
      try {
        await this.ocFetch(`/api/session/${encodeURIComponent(forkId)}`, { method: 'DELETE' })
      } catch {}
    }
  }

  async refreshPermissions(): Promise<OpenCodePermissionRequest[]> {
    if (!this.connected) return []
    try {
      const r = await this.ocFetch('/api/permission/request')
      if (!r.ok) return []
      const json = (await r.json()) as any
      const arr: any[] = Array.isArray(json) ? json : (Array.isArray(json.data) ? json.data : [])
      this.pendingPermissions = arr.map((p) => ({
        id: String(p.id),
        sessionId: String(p.sessionID || p.sessionId || ''),
        permission: p.permission ? String(p.permission) : undefined,
        title: p.title ? String(p.title) : undefined,
        pattern: Array.isArray(p.patterns) ? p.patterns.join(', ') : (p.pattern ? String(p.pattern) : undefined),
        metadata: p.metadata && typeof p.metadata === 'object' ? p.metadata : undefined,
      }))
      this.broadcast({ type: 'opencode:permissions', data: this.pendingPermissions })
      this.broadcastStatus()
      return this.pendingPermissions
    } catch {
      return []
    }
  }

  async replyPermission(
    sessionId: string,
    requestId: string,
    decision: 'once' | 'always' | 'reject',
    message?: string
  ): Promise<void> {
    const r = await this.ocFetch(
      `/api/session/${encodeURIComponent(sessionId)}/permission/${encodeURIComponent(requestId)}/reply`,
      {
        method: 'POST',
        body: JSON.stringify({ decision, ...(message ? { message } : {}) }),
      }
    )
    if (!r.ok) throw new Error(`replyPermission failed (${r.status}): ${await r.text()}`)
    await this.refreshPermissions()
    this.emitActivity(`Permission: ${decision}`, `req=${requestId.slice(0, 12)}`, decision === 'reject' ? 'warn' : 'ok')
  }

  async approveAllPendingPermissions(): Promise<number> {
    const list = await this.refreshPermissions()
    let count = 0
    for (const p of list) {
      if (p.sessionId && p.id) {
        try {
          await this.replyPermission(p.sessionId, p.id, 'once')
          count += 1
        } catch {}
      }
    }
    return count
  }
}
