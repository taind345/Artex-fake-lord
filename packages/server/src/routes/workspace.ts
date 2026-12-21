import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { TerminalPreset, WorkspaceEntry, WsEvent } from '@apilens/shared'
import type { LensDatabase } from '../db/database.js'
import { parseImportInput } from '../importers/index.js'
import type { PtyManager } from '../terminal/ptyManager.js'
import type { ProjectSyncManager } from '../sync/projectSync.js'

const MAX_TEXT_BYTES = 2 * 1024 * 1024 // 2 MB

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico'])
const BINARY_EXTS = new Set([
  '.xlsx', '.xls', '.xlsm', '.docx', '.doc', '.pptx', '.ppt',
  '.pdf', '.zip', '.rar', '.7z', '.tar', '.gz',
  '.sqlite', '.sqlite3', '.db', '.exe', '.dll', '.node', '.so', '.bin', '.woff', '.woff2', '.ttf',
])
const IMPORTABLE_EXTS = new Set(['.xlsx', '.xls', '.csv', '.json', '.har'])

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
}

const SUGGESTED_CANDIDATES = [
  process.cwd(),
  os.homedir(),
]

function isLocalOrigin(origin: string | undefined): boolean {
  if (!origin) return true
  try {
    const u = new URL(origin)
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]'
  } catch {
    return false
  }
}

function assertLocalOrigin(req: FastifyRequest, reply: FastifyReply): boolean {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined
  if (!isLocalOrigin(origin)) {
    void reply.code(403).send({ error: 'Forbidden: non-local origin' })
    return false
  }
  return true
}

function resolveInsideRoot(root: string, relPath: string): string {
  const normRoot = path.resolve(root)
  const cleaned = (relPath || '').replace(/^[\\/]+/, '')
  const target = path.resolve(normRoot, cleaned)
  const rootCmp = process.platform === 'win32' ? normRoot.toLowerCase() : normRoot
  const targetCmp = process.platform === 'win32' ? target.toLowerCase() : target
  if (targetCmp !== rootCmp && !targetCmp.startsWith(rootCmp + path.sep)) {
    throw Object.assign(new Error('Path escapes workspace root'), { statusCode: 403 })
  }
  return target
}

function pickFolderDialog(initialDir?: string): Promise<string | null> {
  return new Promise((resolve) => {
    const safeInitial = initialDir && fs.existsSync(initialDir) ? initialDir.replace(/'/g, "''") : ''
    const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.Opacity = 0
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.ShowInTaskbar = $false
$owner.Show() | Out-Null
$owner.Activate()
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = 'Chon thu muc Project cho API-Lens Workspace'
$dlg.ShowNewFolderButton = $true
${safeInitial ? `$dlg.SelectedPath = '${safeInitial}'` : ''}
$result = $dlg.ShowDialog($owner)
$owner.Close()
$owner.Dispose()
if ($result -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.SelectedPath) {
  [Console]::WriteLine($dlg.SelectedPath)
}
`
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64')
    const proc = spawn('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', encoded], {
      windowsHide: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    let err = ''
    proc.stdout.on('data', (d) => { out += d.toString('utf8') })
    proc.stderr.on('data', (d) => { err += d.toString('utf8') })
    proc.on('close', (code) => {
      if (code !== 0 && err.trim()) {
        console.error('[API-Lens] pickFolderDialog stderr:', err.trim())
      }
      const picked = out.trim().split(/\r?\n/).pop()?.trim() || ''
      resolve(picked || null)
    })
    proc.on('error', (e) => {
      console.error('[API-Lens] pickFolderDialog error:', e)
      resolve(null)
    })
  })
}

export function registerWorkspaceRoutes(
  app: FastifyInstance,
  db: LensDatabase,
  ptyManager: PtyManager,
  projectSync: ProjectSyncManager,
  broadcast: (ev: WsEvent) => void,
  port: number,
  getProxyUrl?: () => string | null,
  onVaultSwitch?: () => void,
  getAttachedSessionId?: () => string | null
): void {
  const getSuggestedRoots = () =>
    SUGGESTED_CANDIDATES.filter((p) => {
      try {
        return fs.existsSync(p) && fs.statSync(p).isDirectory()
      } catch {
        return false
      }
    })

  app.get('/api/workspace', async (req, reply) => {
    if (!assertLocalOrigin(req, reply)) return
    const ws = db.getWorkspace()
    const validCurrent =
      ws.currentRoot && fs.existsSync(ws.currentRoot) && fs.statSync(ws.currentRoot).isDirectory()
        ? ws.currentRoot
        : null
    return {
      currentRoot: validCurrent,
      recentRoots: ws.recentRoots,
      suggestedRoots: getSuggestedRoots(),
    }
  })

  app.post('/api/workspace/open', async (req, reply) => {
    if (!assertLocalOrigin(req, reply)) return
    const body = req.body as { path?: string }
    const raw = (body?.path || '').trim()
    if (!raw) return reply.code(400).send({ error: 'path is required' })
    const resolved = path.resolve(raw)
    try {
      const st = fs.statSync(resolved)
      if (!st.isDirectory()) return reply.code(400).send({ error: 'Path is not a directory' })
    } catch {
      return reply.code(404).send({ error: `Directory not found: ${resolved}` })
    }
    const next = db.setWorkspaceRoot(resolved)
    const store = projectSync.attachRoot(resolved, { autoInit: true })
    onVaultSwitch?.()
    return { ...next, projectStore: store, suggestedRoots: getSuggestedRoots() }
  })

  app.post('/api/workspace/pick-folder', async (req, reply) => {
    if (!assertLocalOrigin(req, reply)) return
    const cur = db.getWorkspace().currentRoot ?? undefined
    const picked = await pickFolderDialog(cur)
    if (!picked) return { cancelled: true }
    const next = db.setWorkspaceRoot(picked)
    const store = projectSync.attachRoot(picked, { autoInit: true })
    onVaultSwitch?.()
    return { cancelled: false, path: picked, ...next, projectStore: store, suggestedRoots: getSuggestedRoots() }
  })

  app.get('/api/workspace/store-status', async (req, reply) => {
    if (!assertLocalOrigin(req, reply)) return
    return projectSync.getStatus()
  })

  app.post('/api/workspace/init-store', async (req, reply) => {
    if (!assertLocalOrigin(req, reply)) return
    const root = db.getWorkspace().currentRoot
    if (!root) return reply.code(400).send({ error: 'Chưa mở thư mục project nào' })
    const status = projectSync.initStore(root)
    return status
  })

  app.post('/api/workspace/sync-now', async (req, reply) => {
    if (!assertLocalOrigin(req, reply)) return
    const res = projectSync.importFromDisk('manual-sync')
    projectSync.exportNow()
    return { ...projectSync.getStatus(), importedChanges: res.changed }
  })

  app.get('/api/workspace/tree', async (req, reply) => {
    if (!assertLocalOrigin(req, reply)) return
    const root = db.getWorkspace().currentRoot
    if (!root) return reply.code(400).send({ error: 'No workspace open' })
    const q = req.query as { rel?: string }
    let targetDir: string
    try {
      targetDir = resolveInsideRoot(root, q.rel || '')
    } catch (err: any) {
      return reply.code(err.statusCode || 403).send({ error: err.message })
    }
    try {
      const dirents = fs.readdirSync(targetDir, { withFileTypes: true })
      const entries: WorkspaceEntry[] = []
      for (const d of dirents) {
        const full = path.join(targetDir, d.name)
        const relPath = path.relative(root, full).split(path.sep).join('/')
        let size = 0
        let mtime = ''
        try {
          const st = fs.statSync(full)
          size = st.size
          mtime = st.mtime.toISOString()
        } catch {}
        entries.push({
          name: d.name,
          relPath,
          isDir: d.isDirectory(),
          size,
          ext: d.isDirectory() ? '' : path.extname(d.name).toLowerCase(),
          mtime,
        })
      }
      entries.sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
      })
      return { root, rel: q.rel || '', entries }
    } catch (err) {
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })

  app.get('/api/workspace/file', async (req, reply) => {
    if (!assertLocalOrigin(req, reply)) return
    const root = db.getWorkspace().currentRoot
    if (!root) return reply.code(400).send({ error: 'No workspace open' })
    const q = req.query as { rel?: string }
    if (!q.rel) return reply.code(400).send({ error: 'rel query param is required' })
    let fullPath: string
    try {
      fullPath = resolveInsideRoot(root, q.rel)
    } catch (err: any) {
      return reply.code(err.statusCode || 403).send({ error: err.message })
    }
    if (!fs.existsSync(fullPath)) return reply.code(404).send({ error: 'File not found' })
    const st = fs.statSync(fullPath)
    if (st.isDirectory()) return reply.code(400).send({ error: 'Path is a directory' })
    const ext = path.extname(fullPath).toLowerCase()
    const importable = IMPORTABLE_EXTS.has(ext)
    const relNorm = path.relative(root, fullPath).split(path.sep).join('/')

    if (IMAGE_EXTS.has(ext)) {
      return {
        relPath: relNorm,
        name: path.basename(fullPath),
        ext,
        kind: 'image' as const,
        size: st.size,
        importable,
        rawUrl: `/api/workspace/raw?rel=${encodeURIComponent(relNorm)}`,
      }
    }

    if (BINARY_EXTS.has(ext) || st.size > MAX_TEXT_BYTES) {
      return {
        relPath: relNorm,
        name: path.basename(fullPath),
        ext,
        kind: 'binary' as const,
        size: st.size,
        importable,
        reason: st.size > MAX_TEXT_BYTES ? `File > 2 MB (${st.size} bytes)` : 'Binary file',
      }
    }

    const content = fs.readFileSync(fullPath, 'utf-8')
    return {
      relPath: relNorm,
      name: path.basename(fullPath),
      ext,
      kind: 'text' as const,
      size: st.size,
      importable,
      content,
    }
  })

  app.get('/api/workspace/raw', async (req, reply) => {
    if (!assertLocalOrigin(req, reply)) return
    const root = db.getWorkspace().currentRoot
    if (!root) return reply.code(400).send({ error: 'No workspace open' })
    const q = req.query as { rel?: string }
    if (!q.rel) return reply.code(400).send({ error: 'rel is required' })
    let fullPath: string
    try {
      fullPath = resolveInsideRoot(root, q.rel)
    } catch (err: any) {
      return reply.code(err.statusCode || 403).send({ error: err.message })
    }
    if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      return reply.code(404).send({ error: 'File not found' })
    }
    const ext = path.extname(fullPath).toLowerCase()
    reply.header('Content-Type', MIME_BY_EXT[ext] || 'application/octet-stream')
    return fs.createReadStream(fullPath)
  })

  app.put('/api/workspace/file', async (req, reply) => {
    if (!assertLocalOrigin(req, reply)) return
    const root = db.getWorkspace().currentRoot
    if (!root) return reply.code(400).send({ error: 'No workspace open' })
    const body = req.body as { relPath?: string; content?: string }
    if (!body?.relPath || typeof body.content !== 'string') {
      return reply.code(400).send({ error: 'relPath and content are required' })
    }
    let fullPath: string
    try {
      fullPath = resolveInsideRoot(root, body.relPath)
    } catch (err: any) {
      return reply.code(err.statusCode || 403).send({ error: err.message })
    }
    fs.mkdirSync(path.dirname(fullPath), { recursive: true })
    fs.writeFileSync(fullPath, body.content, 'utf-8')
    const st = fs.statSync(fullPath)
    if (body.relPath.replace(/\\/g, '/').startsWith('.apilens/')) {
      projectSync.importFromDisk('workspace-editor')
    }
    return { ok: true, relPath: body.relPath, size: st.size, mtime: st.mtime.toISOString() }
  })

  app.post('/api/workspace/file/create', async (req, reply) => {
    if (!assertLocalOrigin(req, reply)) return
    const root = db.getWorkspace().currentRoot
    if (!root) return reply.code(400).send({ error: 'No workspace open' })
    const body = req.body as { relPath?: string; isDir?: boolean; content?: string }
    if (!body?.relPath?.trim()) {
      return reply.code(400).send({ error: 'relPath is required' })
    }
    let fullPath: string
    try {
      fullPath = resolveInsideRoot(root, body.relPath.trim())
    } catch (err: any) {
      return reply.code(err.statusCode || 403).send({ error: err.message })
    }
    if (body.isDir) {
      fs.mkdirSync(fullPath, { recursive: true })
    } else {
      fs.mkdirSync(path.dirname(fullPath), { recursive: true })
      if (!fs.existsSync(fullPath)) {
        fs.writeFileSync(fullPath, body.content ?? '', 'utf-8')
      }
    }
    const relNorm = path.relative(root, fullPath).split(path.sep).join('/')
    return { ok: true, relPath: relNorm, isDir: Boolean(body.isDir) }
  })

  app.post('/api/workspace/file/import-to-map', async (req, reply) => {
    if (!assertLocalOrigin(req, reply)) return
    const root = db.getWorkspace().currentRoot
    if (!root) return reply.code(400).send({ error: 'No workspace open' })
    const body = req.body as { relPath?: string; defaultService?: string }
    if (!body?.relPath) return reply.code(400).send({ error: 'relPath is required' })
    let fullPath: string
    try {
      fullPath = resolveInsideRoot(root, body.relPath)
    } catch (err: any) {
      return reply.code(err.statusCode || 403).send({ error: err.message })
    }
    try {
      const parsed = parseImportInput({
        filePath: fullPath,
        format: 'auto',
        defaultService: body.defaultService,
      })
      const endpoints = db.bulkUpsertEndpoints(parsed.items, true)
      const services = db.getFullSnapshot().services
      for (const s of services) broadcast({ type: 'service:upserted', data: s })
      for (const ep of endpoints) broadcast({ type: 'endpoint:upserted', data: ep })
      broadcast({
        type: 'import:completed',
        data: { count: endpoints.length, source: parsed.format as any, endpoints },
      })
      projectSync.scheduleExport()
      return { count: endpoints.length, format: parsed.format, endpoints }
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })

  // Terminal REST routes
  app.get('/api/terminals', async (req, reply) => {
    if (!assertLocalOrigin(req, reply)) return
    return { terminals: ptyManager.list() }
  })

  app.post('/api/terminals', async (req, reply) => {
    if (!assertLocalOrigin(req, reply)) return
    const body = (req.body as {
      title?: string
      cwd?: string
      preset?: TerminalPreset
      cols?: number
      rows?: number
    } | undefined) ?? {}
    const cwd = body.cwd || db.getWorkspace().currentRoot || process.cwd()
    try {
      const info = ptyManager.spawn({
        title: body.title,
        cwd,
        preset: body.preset,
        cols: body.cols,
        rows: body.rows,
        port,
        proxyUrl: getProxyUrl?.() ?? null,
        opencodeSessionId: body.preset === 'opencode' ? (getAttachedSessionId?.() ?? null) : null,
        autoApprove: db.getGovernance().autoApprove,
      })
      return info
    } catch (err) {
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })

  app.delete('/api/terminals/:id', async (req, reply) => {
    if (!assertLocalOrigin(req, reply)) return
    const { id } = req.params as { id: string }
    return { deleted: ptyManager.kill(id) }
  })

  // Terminal WebSocket stream
  app.get('/ws/terminal/:id', { websocket: true }, (socket, req) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined
    if (!isLocalOrigin(origin)) {
      socket.close(1008, 'Forbidden origin')
      return
    }
    const { id } = req.params as { id: string }
    const attached = ptyManager.attach(id, {
      onData: (data) => {
        if (socket.readyState === 1) {
          socket.send(JSON.stringify({ type: 'data', data }))
        }
      },
      onExit: (exitCode) => {
        if (socket.readyState === 1) {
          socket.send(JSON.stringify({ type: 'exit', exitCode }))
        }
      },
    })

    if (!attached) {
      socket.send(JSON.stringify({ type: 'error', error: 'Terminal session not found' }))
      socket.close(1008, 'Not found')
      return
    }

    if (attached.scrollback) {
      socket.send(JSON.stringify({ type: 'data', data: attached.scrollback }))
    }
    if (!attached.alive) {
      socket.send(JSON.stringify({ type: 'exit', exitCode: attached.exitCode ?? 0 }))
    }

    socket.on('message', (raw: Buffer | string) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; data?: string; cols?: number; rows?: number }
        if (msg.type === 'input' && typeof msg.data === 'string') {
          ptyManager.write(id, msg.data)
        } else if (msg.type === 'resize' && typeof msg.cols === 'number' && typeof msg.rows === 'number') {
          ptyManager.resize(id, msg.cols, msg.rows)
        }
      } catch {}
    })

    socket.on('close', () => {
      attached.detach()
    })
    socket.on('error', () => {
      attached.detach()
    })
  })

  // Save clipboard/drag-dropped image into .apilens/assets/ for Terminal & AI Chat paste
  app.post('/api/workspace/paste-image', async (req, reply) => {
    if (!assertLocalOrigin(req, reply)) return
    const body = (req.body as { dataBase64?: string; mimeType?: string; fileName?: string } | undefined) ?? {}
    const raw = (body.dataBase64 || '').trim()
    if (!raw) return reply.code(400).send({ error: 'dataBase64 is required' })

    let mime = (body.mimeType || 'image/png').toLowerCase()
    let b64 = raw
    const dataUrlMatch = raw.match(/^data:([^;]+);base64,(.+)$/)
    if (dataUrlMatch) {
      mime = dataUrlMatch[1].toLowerCase()
      b64 = dataUrlMatch[2]
    }
    const buf = Buffer.from(b64, 'base64')
    if (buf.length === 0) return reply.code(400).send({ error: 'Invalid image payload' })
    if (buf.length > 10 * 1024 * 1024) {
      return reply.code(413).send({ error: 'Image exceeds 10MB limit' })
    }

    const ext =
      mime.includes('jpeg') || mime.includes('jpg')
        ? '.jpg'
        : mime.includes('webp')
        ? '.webp'
        : mime.includes('gif')
        ? '.gif'
        : '.png'
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const rand = Math.random().toString(16).slice(2, 6)
    const safeBase = (body.fileName || '')
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32)
    const filename = `${safeBase ? `${safeBase}-` : 'paste-'}${stamp}-${rand}${ext}`

    const root = db.getWorkspace().currentRoot
    const targetDir = root && fs.existsSync(root)
      ? path.join(root, '.apilens', 'assets')
      : path.join(process.cwd(), 'data', 'assets')
    fs.mkdirSync(targetDir, { recursive: true })
    const absPath = path.join(targetDir, filename)
    fs.writeFileSync(absPath, buf)

    const relPath =
      root && fs.existsSync(root)
        ? path.relative(root, absPath).replace(/\\/g, '/')
        : absPath.replace(/\\/g, '/')
    return { filename, absPath, relPath, sizeBytes: buf.length }
  })
}
