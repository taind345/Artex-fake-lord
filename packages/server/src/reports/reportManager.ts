import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import type {
  NoteAuthorKind,
  ReportDoc,
  ReportSeverity,
  ReportStatus,
  WsEvent,
} from '@apilens/shared'

const VALID_SEVERITY = new Set<ReportSeverity>(['critical', 'high', 'medium', 'low', 'info'])
const VALID_STATUS = new Set<ReportStatus>(['draft', 'review', 'confirmed', 'fixed'])
const SEVERITY_RANK: Record<ReportSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
}

const IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

const EXT_TO_IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

const MAX_ASSET_BYTES = 10 * 1024 * 1024 // 10 MB

function sanitizeId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80)
}

function parseScalar(raw: string): unknown {
  const v = raw.trim()
  if (v === '' || v === 'null' || v === '~') return null
  if (v === 'true') return true
  if (v === 'false') return false
  if (v.startsWith('[') && v.endsWith(']')) {
    const inner = v.slice(1, -1).trim()
    if (!inner) return []
    return inner
      .split(',')
      .map((item) => item.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean)
  }
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    try {
      if (v.startsWith('"')) return JSON.parse(v)
    } catch {}
    return v.slice(1, -1)
  }
  return v
}

function parseFrontmatter(raw: string): { meta: Record<string, unknown>; body: string } {
  const normalized = raw.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) {
    return { meta: {}, body: normalized }
  }
  const endIdx = normalized.indexOf('\n---\n', 4)
  if (endIdx < 0) {
    return { meta: {}, body: normalized }
  }
  const header = normalized.slice(4, endIdx)
  const body = normalized.slice(endIdx + 5).replace(/^\n+/, '')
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

function serializeReport(doc: ReportDoc): string {
  const tagsYaml = `[${doc.tags.map((t) => JSON.stringify(t)).join(', ')}]`
  const tracesYaml = `[${(doc.traceIds ?? []).map((t) => JSON.stringify(t)).join(', ')}]`
  const fm = [
    '---',
    `id: ${doc.id}`,
    `title: ${JSON.stringify(doc.title)}`,
    `severity: ${doc.severity}`,
    `status: ${doc.status}`,
    `endpointId: ${doc.endpointId ? JSON.stringify(doc.endpointId) : 'null'}`,
    `traceIds: ${tracesYaml}`,
    `tags: ${tagsYaml}`,
    `authorKind: ${doc.authorKind}`,
    `authorName: ${JSON.stringify(doc.authorName)}`,
    `createdAt: ${doc.createdAt}`,
    `updatedAt: ${doc.updatedAt}`,
    '---',
    '',
    doc.content.replace(/\r\n/g, '\n'),
  ]
  return fm.join('\n')
}

function formatStamp(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

export class ReportManager {
  private watcher: fs.FSWatcher | null = null
  private watchedDir: string | null = null
  private debounceTimer: NodeJS.Timeout | null = null
  private suppressWatcherUntil = 0
  private lastWrittenContent = new Map<string, string>()

  constructor(
    private readonly getStoreDir: () => string | null,
    private readonly fallbackDataDir: string,
    private readonly broadcast: (ev: WsEvent) => void
  ) {}

  getReportsDir(): string {
    const storeDir = this.getStoreDir()
    if (storeDir) return path.join(storeDir, 'reports')
    return path.join(this.fallbackDataDir, 'reports')
  }

  getAssetsDir(): string {
    return path.join(this.getReportsDir(), 'assets')
  }

  private ensureDirs(): string {
    const dir = this.getReportsDir()
    const assets = path.join(dir, 'assets')
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    if (!fs.existsSync(assets)) fs.mkdirSync(assets, { recursive: true })
    return dir
  }

  reattach(): void {
    const dir = this.ensureDirs()
    if (this.watchedDir === dir && this.watcher) return
    this.close()
    this.watchedDir = dir
    this.lastWrittenContent.clear()
    try {
      this.watcher = fs.watch(dir, { persistent: false }, (_eventType, fname) => {
        const name = fname ? String(fname) : ''
        if (!name || !name.toLowerCase().endsWith('.md')) return
        if (name.toLowerCase() === 'latest-report.md') return
        if (this.debounceTimer) clearTimeout(this.debounceTimer)
        const delay = Math.max(350, this.suppressWatcherUntil - Date.now() + 80)
        this.debounceTimer = setTimeout(() => {
          this.debounceTimer = null
          this.syncFileFromDisk(name)
        }, delay)
      })
    } catch {
      this.watcher = null
    }
  }

  close(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    if (this.watcher) {
      try {
        this.watcher.close()
      } catch {}
      this.watcher = null
    }
    this.watchedDir = null
  }

  private parseFile(fullPath: string, filename: string): ReportDoc | null {
    try {
      const raw = fs.readFileSync(fullPath, 'utf-8')
      const st = fs.statSync(fullPath)
      const { meta, body } = parseFrontmatter(raw)
      const base = path.basename(filename, '.md')
      const rawId = typeof meta.id === 'string' && meta.id.trim() ? meta.id.trim() : base
      const id = sanitizeId(rawId) || sanitizeId(base) || `rep_${crypto.randomBytes(3).toString('hex')}`

      const headingMatch = body.match(/^#\s+(.+)$/m)
      const title =
        typeof meta.title === 'string' && meta.title.trim()
          ? meta.title.trim()
          : headingMatch?.[1]?.trim() || base

      const sevRaw = String(meta.severity || 'medium').toLowerCase() as ReportSeverity
      const severity: ReportSeverity = VALID_SEVERITY.has(sevRaw) ? sevRaw : 'medium'

      const statusRaw = String(meta.status || 'draft').toLowerCase() as ReportStatus
      const status: ReportStatus = VALID_STATUS.has(statusRaw) ? statusRaw : 'draft'

      const endpointId =
        typeof meta.endpointId === 'string' && meta.endpointId.trim() && meta.endpointId !== 'null'
          ? meta.endpointId.trim()
          : null

      const tags = Array.isArray(meta.tags)
        ? meta.tags.map((t) => String(t).trim()).filter(Boolean)
        : []

      const traceIds = Array.isArray(meta.traceIds)
        ? meta.traceIds.map((t) => String(t).trim()).filter(Boolean)
        : []

      const authorKind: NoteAuthorKind = meta.authorKind === 'ai' ? 'ai' : 'human'
      const authorName =
        typeof meta.authorName === 'string' && meta.authorName.trim()
          ? meta.authorName.trim()
          : authorKind === 'ai'
          ? 'ai'
          : 'You'

      const createdAt =
        typeof meta.createdAt === 'string' && meta.createdAt.trim()
          ? meta.createdAt.trim()
          : st.birthtime.toISOString()
      const updatedAt =
        typeof meta.updatedAt === 'string' && meta.updatedAt.trim()
          ? meta.updatedAt.trim()
          : st.mtime.toISOString()

      return {
        id,
        filename,
        title,
        severity,
        status,
        endpointId,
        traceIds,
        tags,
        authorKind,
        authorName,
        content: body,
        createdAt,
        updatedAt,
      }
    } catch {
      return null
    }
  }

  private syncFileFromDisk(filename: string): void {
    const dir = this.ensureDirs()
    const full = path.join(dir, filename)
    if (!fs.existsSync(full)) {
      const id = sanitizeId(path.basename(filename, '.md'))
      this.lastWrittenContent.delete(filename)
      if (id) this.broadcast({ type: 'report:deleted', data: { id } })
      return
    }
    try {
      const raw = fs.readFileSync(full, 'utf-8')
      if (this.lastWrittenContent.get(filename) === raw) return
      const doc = this.parseFile(full, filename)
      if (doc) {
        this.lastWrittenContent.set(filename, raw)
        this.broadcast({ type: 'report:upserted', data: doc })
      }
    } catch {}
  }

  listReports(): ReportDoc[] {
    const dir = this.ensureDirs()
    const items: ReportDoc[] = []
    let files: string[] = []
    try {
      files = fs.readdirSync(dir)
    } catch {
      return []
    }
    for (const fname of files) {
      if (!fname.toLowerCase().endsWith('.md')) continue
      if (fname.toLowerCase() === 'latest-report.md') continue
      const full = path.join(dir, fname)
      try {
        if (!fs.statSync(full).isFile()) continue
      } catch {
        continue
      }
      const doc = this.parseFile(full, fname)
      if (doc) items.push(doc)
    }
    items.sort((a, b) => {
      const rDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]
      if (rDiff !== 0) return rDiff
      return b.updatedAt.localeCompare(a.updatedAt)
    })
    return items
  }

  private findFileForId(id: string): { filename: string; fullPath: string; doc: ReportDoc } | null {
    const clean = sanitizeId(id)
    if (!clean) return null
    const dir = this.ensureDirs()
    let files: string[] = []
    try {
      files = fs.readdirSync(dir)
    } catch {
      return null
    }
    for (const fname of files) {
      if (!fname.toLowerCase().endsWith('.md')) continue
      if (fname.toLowerCase() === 'latest-report.md') continue
      const fullPath = path.join(dir, fname)
      const doc = this.parseFile(fullPath, fname)
      if (!doc) continue
      const baseClean = sanitizeId(path.basename(fname, '.md'))
      if (doc.id === clean || baseClean === clean || doc.id === id) {
        return { filename: fname, fullPath, doc }
      }
    }
    return null
  }

  getReport(id: string): ReportDoc | null {
    return this.findFileForId(id)?.doc ?? null
  }

  private writeDoc(filename: string, doc: ReportDoc): ReportDoc {
    const dir = this.ensureDirs()
    const full = path.join(dir, filename)
    const content = serializeReport(doc)
    const tmp = `${full}.tmp.${process.pid}`
    this.suppressWatcherUntil = Date.now() + 650
    this.lastWrittenContent.set(filename, content)
    fs.writeFileSync(tmp, content, 'utf-8')
    fs.renameSync(tmp, full)
    this.broadcast({ type: 'report:upserted', data: doc })
    return doc
  }

  upsertReport(input: {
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
  }): ReportDoc {
    const now = new Date().toISOString()
    const existingHit = input.id ? this.findFileForId(input.id) : null
    const existing = existingHit?.doc ?? null

    const id = existing
      ? existing.id
      : input.id
      ? sanitizeId(input.id) || `rep_${crypto.randomBytes(4).toString('hex')}`
      : `rep_${crypto.randomBytes(4).toString('hex')}`
    const filename = existingHit ? existingHit.filename : `${id}.md`

    const sevRaw = String(input.severity || existing?.severity || 'medium').toLowerCase() as ReportSeverity
    const severity: ReportSeverity = VALID_SEVERITY.has(sevRaw) ? sevRaw : 'medium'

    const statusRaw = String(input.status || existing?.status || 'draft').toLowerCase() as ReportStatus
    const status: ReportStatus = VALID_STATUS.has(statusRaw) ? statusRaw : 'draft'

    const authorKind: NoteAuthorKind = input.authorKind ?? existing?.authorKind ?? 'human'
    const authorName =
      input.authorName?.trim() || existing?.authorName || (authorKind === 'ai' ? 'ai' : 'You')

    const doc: ReportDoc = {
      id,
      filename,
      title: input.title !== undefined ? input.title.trim() || 'Untitled Report' : existing?.title || 'Untitled Report',
      severity,
      status,
      endpointId: input.endpointId !== undefined ? input.endpointId : existing?.endpointId ?? null,
      traceIds:
        input.traceIds !== undefined
          ? Array.from(new Set(input.traceIds.map((t) => String(t).trim()).filter(Boolean)))
          : existing?.traceIds ?? [],
      tags: input.tags !== undefined ? input.tags.map((t) => t.trim()).filter(Boolean) : existing?.tags ?? [],
      authorKind,
      authorName,
      content: input.content !== undefined ? input.content : existing?.content ?? '',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    return this.writeDoc(filename, doc)
  }

  patchReport(
    id: string,
    patch: Partial<
      Pick<
        ReportDoc,
        'title' | 'severity' | 'status' | 'endpointId' | 'traceIds' | 'tags' | 'content' | 'authorKind' | 'authorName'
      >
    >
  ): ReportDoc | null {
    const hit = this.findFileForId(id)
    if (!hit) return null
    const existing = hit.doc
    const now = new Date().toISOString()

    const sevRaw = patch.severity ? (String(patch.severity).toLowerCase() as ReportSeverity) : existing.severity
    const severity: ReportSeverity = VALID_SEVERITY.has(sevRaw) ? sevRaw : existing.severity

    const statusRaw = patch.status ? (String(patch.status).toLowerCase() as ReportStatus) : existing.status
    const status: ReportStatus = VALID_STATUS.has(statusRaw) ? statusRaw : existing.status

    const doc: ReportDoc = {
      ...existing,
      title: patch.title !== undefined ? patch.title.trim() || existing.title : existing.title,
      severity,
      status,
      endpointId: patch.endpointId !== undefined ? patch.endpointId : existing.endpointId,
      traceIds:
        patch.traceIds !== undefined
          ? Array.from(new Set(patch.traceIds.map((t) => String(t).trim()).filter(Boolean)))
          : existing.traceIds ?? [],
      tags: patch.tags !== undefined ? patch.tags.map((t) => t.trim()).filter(Boolean) : existing.tags,
      content: patch.content !== undefined ? patch.content : existing.content,
      authorKind: patch.authorKind ?? existing.authorKind,
      authorName: patch.authorName ?? existing.authorName,
      updatedAt: now,
    }
    return this.writeDoc(hit.filename, doc)
  }

  deleteReport(id: string): boolean {
    const hit = this.findFileForId(id)
    if (!hit) return false
    try {
      this.suppressWatcherUntil = Date.now() + 650
      this.lastWrittenContent.delete(hit.filename)
      fs.unlinkSync(hit.fullPath)
      this.broadcast({ type: 'report:deleted', data: { id: hit.doc.id } })
      return true
    } catch {
      return false
    }
  }

  saveAsset(input: {
    dataBase64: string
    mimeType?: string
    fileName?: string
  }): { filename: string; markdownUrl: string; previewUrl: string; sizeBytes: number } {
    let rawB64 = (input.dataBase64 || '').trim()
    let detectedMime = (input.mimeType || '').toLowerCase().trim()

    const dataUrlMatch = rawB64.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/s)
    if (dataUrlMatch) {
      detectedMime = dataUrlMatch[1].toLowerCase()
      rawB64 = dataUrlMatch[2]
    }

    let ext = IMAGE_MIME_TO_EXT[detectedMime] || ''
    if (!ext && input.fileName) {
      const fExt = path.extname(input.fileName).toLowerCase()
      if (EXT_TO_IMAGE_MIME[fExt]) ext = fExt.slice(1).replace('jpeg', 'jpg')
    }
    if (!ext) {
      throw new Error('Unsupported image format (only png, jpg, jpeg, webp, gif)')
    }

    const buf = Buffer.from(rawB64.replace(/\s+/g, ''), 'base64')
    if (buf.length === 0) {
      throw new Error('Empty image payload')
    }
    if (buf.length > MAX_ASSET_BYTES) {
      throw new Error('Image exceeds 10 MB limit')
    }

    this.ensureDirs()
    const assetsDir = this.getAssetsDir()
    const filename = `img-${formatStamp()}-${crypto.randomBytes(2).toString('hex')}.${ext}`
    const full = path.join(assetsDir, filename)
    fs.writeFileSync(full, buf)

    return {
      filename,
      markdownUrl: `./assets/${filename}`,
      previewUrl: `/api/reports/assets/${filename}`,
      sizeBytes: buf.length,
    }
  }

  resolveAssetPath(filename: string): { filePath: string; contentType: string } | null {
    if (!/^[a-zA-Z0-9._-]+$/.test(filename) || filename.includes('..')) {
      return null
    }
    const ext = path.extname(filename).toLowerCase()
    const contentType = EXT_TO_IMAGE_MIME[ext]
    if (!contentType) return null
    const filePath = path.join(this.getAssetsDir(), filename)
    if (!fs.existsSync(filePath)) return null
    try {
      if (!fs.statSync(filePath).isFile()) return null
    } catch {
      return null
    }
    return { filePath, contentType }
  }
}
