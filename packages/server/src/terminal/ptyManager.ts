import crypto from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import type { IPty } from '@lydell/node-pty'
import type { TerminalInfo, TerminalPreset } from '@apilens/shared'

const require = createRequire(import.meta.url)
const nodePty = require('@lydell/node-pty') as typeof import('@lydell/node-pty')

const MAX_SCROLLBACK = 64 * 1024

type TerminalListener =
  | { onData: (data: string) => void; onExit: (exitCode: number) => void }

interface TerminalSession {
  id: string
  title: string
  cwd: string
  preset: TerminalPreset
  alive: boolean
  exitCode: number | null
  createdAt: string
  scrollback: string
  pty: IPty
  listeners: Set<TerminalListener>
}

export class PtyManager {
  private readonly sessions = new Map<string, TerminalSession>()

  list(): TerminalInfo[] {
    return Array.from(this.sessions.values()).map((s) => ({
      id: s.id,
      title: s.title,
      cwd: s.cwd,
      preset: s.preset,
      alive: s.alive,
      createdAt: s.createdAt,
    }))
  }

  get(id: string): TerminalSession | undefined {
    return this.sessions.get(id)
  }

  spawn(opts: {
    title?: string
    cwd?: string
    preset?: TerminalPreset
    cols?: number
    rows?: number
    port: number
    proxyUrl?: string | null
    opencodeSessionId?: string | null
    autoApprove?: boolean
  }): TerminalInfo {
    const preset: TerminalPreset = opts.preset ?? 'powershell'
    const fallbackCwd = process.cwd()
    const cwd = opts.cwd && fs.existsSync(opts.cwd) && fs.statSync(opts.cwd).isDirectory()
      ? opts.cwd
      : fallbackCwd

    const cols = Math.max(20, Math.min(400, Number(opts.cols) || 100))
    const rows = Math.max(5, Math.min(160, Number(opts.rows) || 28))

    let file = 'powershell.exe'
    let args: string[] = ['-NoLogo']
    let defaultTitle = 'PowerShell'

    if (preset === 'opencode') {
      const ocFlags: string[] = []
      if (opts.opencodeSessionId && /^[a-zA-Z0-9_-]+$/.test(opts.opencodeSessionId)) {
        ocFlags.push('--session', opts.opencodeSessionId)
      }
      if (opts.autoApprove) {
        ocFlags.push('--auto')
      }
      const ocCmd = ['opencode', ...ocFlags].join(' ')
      file = 'powershell.exe'
      args = ['-NoLogo', '-NoExit', '-Command', ocCmd]
      defaultTitle = opts.opencodeSessionId ? 'OpenCode (Synced)' : 'OpenCode'
    } else if (preset === 'agy') {
      file = 'powershell.exe'
      args = ['-NoLogo', '-NoExit', '-Command', 'agy']
      defaultTitle = 'AGY'
    } else if (preset === 'cmd') {
      file = 'cmd.exe'
      args = []
      defaultTitle = 'CMD'
    }

    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined) env[k] = v
    }
    env.APILENS_URL = `http://127.0.0.1:${opts.port}`
    env.NO_PROXY = '127.0.0.1,localhost'
    if (opts.proxyUrl) {
      env.HTTP_PROXY = opts.proxyUrl
      env.HTTPS_PROXY = opts.proxyUrl
      env.http_proxy = opts.proxyUrl
      env.https_proxy = opts.proxyUrl
    }
    env.TERM = 'xterm-256color'
    env.COLORTERM = 'truecolor'

    const pty = nodePty.spawn(file, args, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd,
      env,
      useConpty: true,
    })

    const id = `term_${crypto.randomBytes(4).toString('hex')}`
    const session: TerminalSession = {
      id,
      title: opts.title?.trim() || defaultTitle,
      cwd,
      preset,
      alive: true,
      exitCode: null,
      createdAt: new Date().toISOString(),
      scrollback: '',
      pty,
      listeners: new Set(),
    }

    pty.onData((data) => {
      session.scrollback += data
      if (session.scrollback.length > MAX_SCROLLBACK) {
        session.scrollback = session.scrollback.slice(session.scrollback.length - MAX_SCROLLBACK)
      }
      for (const l of session.listeners) {
        try {
          l.onData(data)
        } catch {}
      }
    })

    pty.onExit(({ exitCode }) => {
      session.alive = false
      session.exitCode = exitCode
      for (const l of session.listeners) {
        try {
          l.onExit(exitCode)
        } catch {}
      }
    })

    this.sessions.set(id, session)

    return {
      id: session.id,
      title: session.title,
      cwd: session.cwd,
      preset: session.preset,
      alive: session.alive,
      createdAt: session.createdAt,
    }
  }

  attach(id: string, listener: TerminalListener): { scrollback: string; alive: boolean; exitCode: number | null; detach: () => void } | null {
    const session = this.sessions.get(id)
    if (!session) return null
    session.listeners.add(listener)
    return {
      scrollback: session.scrollback,
      alive: session.alive,
      exitCode: session.exitCode,
      detach: () => {
        session.listeners.delete(listener)
      },
    }
  }

  write(id: string, data: string): boolean {
    const session = this.sessions.get(id)
    if (!session || !session.alive) return false
    session.pty.write(data)
    return true
  }

  resize(id: string, cols: number, rows: number): boolean {
    const session = this.sessions.get(id)
    if (!session || !session.alive) return false
    const c = Math.max(20, Math.min(400, Math.floor(cols)))
    const r = Math.max(5, Math.min(160, Math.floor(rows)))
    try {
      session.pty.resize(c, r)
      return true
    } catch {
      return false
    }
  }

  kill(id: string): boolean {
    const session = this.sessions.get(id)
    if (!session) return false
    this.sessions.delete(id)
    if (session.alive) {
      session.alive = false
      try {
        session.pty.kill()
      } catch {}
    }
    return true
  }

  killAll(): void {
    for (const id of Array.from(this.sessions.keys())) {
      this.kill(id)
    }
  }
}
