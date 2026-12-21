import crypto from 'node:crypto'
import type { ApprovalItem, EndpointNode, HttpMethod, WsEvent } from '@apilens/shared'
import type { LensDatabase } from '../db/database.js'

const READ_METHODS = new Set<HttpMethod>(['GET', 'HEAD', 'OPTIONS'])

interface PendingApprovalEntry {
  item: ApprovalItem
  resolve: (decision: { approved: boolean; reason?: string; allowMethodInSession?: boolean }) => void
  timer: NodeJS.Timeout
}

export class GovernanceEngine {
  private readonly pending = new Map<string, PendingApprovalEntry>()
  private readonly requestTimestamps: number[] = []
  private readonly broadcast: (ev: WsEvent) => void

  constructor(
    private readonly db: LensDatabase,
    broadcast: (ev: WsEvent) => void
  ) {
    this.broadcast = broadcast
  }

  listApprovals(): ApprovalItem[] {
    return Array.from(this.pending.values()).map((p) => p.item)
  }

  checkScope(
    method: HttpMethod,
    rawUrl: string,
    endpoint: EndpointNode
  ): { ok: true; needsApprovalReason?: string } | { ok: false; reason: string } {
    const cfg = this.db.getGovernance()

    if (cfg.paused) {
      return { ok: false, reason: 'Session is PAUSED by operator Kill Switch' }
    }
    if (cfg.requestsUsed >= cfg.maxRequestsPerSession) {
      return { ok: false, reason: `Session request budget exceeded (${cfg.maxRequestsPerSession})` }
    }
    if (endpoint.pinState === 'out_of_scope') {
      return { ok: false, reason: 'Endpoint is pinned Out-of-Scope by operator' }
    }

    let host = ''
    let pathname = rawUrl
    try {
      const u = new URL(rawUrl)
      host = u.host.toLowerCase()
      pathname = u.pathname.toLowerCase()
    } catch {
      return { ok: false, reason: `Invalid URL: ${rawUrl}` }
    }

    if (cfg.allowHosts.length > 0) {
      const allowed = cfg.allowHosts.some((h) => {
        const clean = h.trim().toLowerCase()
        return clean && (host === clean || host.endsWith(`.${clean}`))
      })
      if (!allowed) {
        return { ok: false, reason: `Host "${host}" is not in allowHosts` }
      }
    }

    for (const pat of cfg.denyPathPatterns) {
      const clean = pat.trim().toLowerCase()
      if (clean && pathname.includes(clean)) {
        return { ok: false, reason: `Path matches hard denylist pattern "${clean}"` }
      }
    }

    // Simple sliding 1-second rate limiter
    const now = Date.now()
    while (this.requestTimestamps.length > 0 && now - this.requestTimestamps[0] > 1000) {
      this.requestTimestamps.shift()
    }
    if (this.requestTimestamps.length >= Math.max(1, cfg.rateLimitPerSec)) {
      return { ok: false, reason: `Rate limit reached (${cfg.rateLimitPerSec} req/s)` }
    }
    this.requestTimestamps.push(now)

    if (cfg.autoApprove) {
      return { ok: true }
    }

    const isWrite = !READ_METHODS.has(method)
    if (cfg.mode === 'approve_all') {
      return { ok: true, needsApprovalReason: 'Mode is Approve Every Call' }
    }
    if (cfg.mode === 'read_only' && isWrite && !cfg.allowedWriteMethodsInSession.includes(method)) {
      return {
        ok: true,
        needsApprovalReason: `Write method ${method} requires operator approval in Read-Only Safe mode`,
      }
    }

    return { ok: true }
  }

  requestApproval(input: Omit<ApprovalItem, 'id' | 'createdAt'>): Promise<{
    approved: boolean
    reason?: string
    allowMethodInSession?: boolean
  }> {
    const id = `apr_${crypto.randomBytes(4).toString('hex')}`
    const item: ApprovalItem = {
      ...input,
      id,
      createdAt: new Date().toISOString(),
    }

    this.broadcast({ type: 'approval:created', data: item })

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return
        this.pending.delete(id)
        this.broadcast({ type: 'approval:resolved', data: { id, decision: 'rejected' } })
        resolve({ approved: false, reason: 'Approval timed out after 120s' })
      }, 120_000)

      this.pending.set(id, { item, resolve, timer })
    })
  }

  decideApproval(
    id: string,
    decision: 'approve' | 'reject',
    options?: { reason?: string; allowMethodInSession?: boolean }
  ): boolean {
    const entry = this.pending.get(id)
    if (!entry) return false
    clearTimeout(entry.timer)
    this.pending.delete(id)

    if (decision === 'approve' && options?.allowMethodInSession) {
      const cfg = this.db.getGovernance()
      if (!cfg.allowedWriteMethodsInSession.includes(entry.item.method)) {
        cfg.allowedWriteMethodsInSession.push(entry.item.method)
        this.db.saveGovernance(cfg)
        this.broadcast({ type: 'governance:updated', data: cfg })
      }
    }

    this.broadcast({
      type: 'approval:resolved',
      data: { id, decision: decision === 'approve' ? 'approved' : 'rejected' },
    })

    entry.resolve({
      approved: decision === 'approve',
      reason: options?.reason,
      allowMethodInSession: options?.allowMethodInSession,
    })
    return true
  }

  rejectAllPending(reason = 'Paused by operator Kill Switch'): void {
    for (const id of Array.from(this.pending.keys())) {
      this.decideApproval(id, 'reject', { reason })
    }
  }

  approveAllPending(): number {
    let count = 0
    for (const id of Array.from(this.pending.keys())) {
      if (this.decideApproval(id, 'approve', { reason: 'Auto-approved by operator toggle' })) {
        count += 1
      }
    }
    return count
  }

  injectProfileHeaders(profileName: string, baseHeaders: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = { ...baseHeaders }
    const profile = this.db.getStoredAuthProfile(profileName || 'anon')
    if (!profile || profile.authScheme === 'None' || !profile.secretValue) {
      return out
    }
    const alreadySet = Object.keys(out).some((k) => k.toLowerCase() === profile.headerName.toLowerCase())
    if (alreadySet) return out

    if (profile.authScheme === 'Bearer') {
      out[profile.headerName] = profile.secretValue.startsWith('Bearer ')
        ? profile.secretValue
        : `Bearer ${profile.secretValue}`
    } else if (profile.authScheme === 'Basic') {
      out[profile.headerName] = profile.secretValue.startsWith('Basic ')
        ? profile.secretValue
        : `Basic ${profile.secretValue}`
    } else if (profile.authScheme === 'Cookie') {
      out['Cookie'] = profile.secretValue
    } else {
      out[profile.headerName] = profile.secretValue
    }
    return out
  }
}
