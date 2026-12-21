import fs from 'node:fs'
import path from 'node:path'
import * as XLSX from 'xlsx'
import type { EndpointSource, HttpMethod, ImportEndpointCandidate } from '@apilens/shared'

const VALID_METHODS = new Set<HttpMethod>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
const URL_IN_TEXT_RE = /https?:\/\/[^\s"'(),;<>]+/gi
const METHOD_PATH_RE = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S+)/i

function toMethod(raw: unknown): HttpMethod {
  const s = String(raw ?? 'GET').trim().toUpperCase()
  return VALID_METHODS.has(s as HttpMethod) ? (s as HttpMethod) : 'GET'
}

export interface ImportRequestInput {
  format?: 'auto' | 'excel' | 'openapi' | 'postman' | 'har' | 'routes'
  filePath?: string
  fileName?: string
  contentBase64?: string
  contentText?: string
  defaultService?: string
}

function detectFormat(input: ImportRequestInput): Exclude<ImportRequestInput['format'], 'auto' | undefined> {
  if (input.format && input.format !== 'auto') return input.format
  const ref = (input.filePath || input.fileName || '').toLowerCase()
  if (ref.endsWith('.xlsx') || ref.endsWith('.xls') || ref.endsWith('.csv')) return 'excel'
  if (ref.endsWith('.har')) return 'har'
  if (ref.endsWith('.json')) {
    const txt = input.contentText || (input.filePath ? fs.readFileSync(input.filePath, 'utf-8') : '')
    if (txt.includes('"openapi"') || txt.includes('"swagger"')) return 'openapi'
    if (txt.includes('"info"') && txt.includes('"item"')) return 'postman'
    if (txt.includes('"log"') && txt.includes('"entries"')) return 'har'
    return 'openapi'
  }
  return 'routes'
}

function parseExcelBuffer(buf: Buffer, defaultService?: string): ImportEndpointCandidate[] {
  const wb = XLSX.read(buf, { type: 'buffer' })
  const out: ImportEndpointCandidate[] = []

  const pick = (row: Record<string, unknown>, patterns: RegExp[]): string => {
    for (const [k, v] of Object.entries(row)) {
      const key = k.trim().toLowerCase()
      if (patterns.some((p) => p.test(key)) && v !== null && v !== undefined && String(v).trim()) {
        return String(v).trim()
      }
    }
    return ''
  }

  for (const sheetName of wb.SheetNames) {
    const sheet = wb.Sheets[sheetName]
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' })
    for (const row of rows) {
      const service =
        pick(row, [/service/, /hệ thống/, /he thong/, /system/, /module/, /tên hệ thống/]) ||
        defaultService ||
        undefined
      const rawMethod = pick(row, [/^method$/, /phương thức/, /http method/])
      const rawUrl = pick(row, [/^url$/, /endpoint/, /api/, /domain/, /địa chỉ/, /path/, /uri/])
      const summary = pick(row, [/summary/, /title/, /chức năng/, /tên api/, /mô tả ngắn/])
      const description = pick(row, [/desc/, /mô tả/, /ghi chú/, /note/])
      const env = pick(row, [/môi trường/, /env/])
      const tags = [sheetName, env].filter(Boolean)

      if (rawUrl) {
        // Support multi-line cells (e.g. MB Bank scope Excel sheets with multiple URLs in one cell)
        const embeddedUrls = rawUrl.match(URL_IN_TEXT_RE)
        if (embeddedUrls && embeddedUrls.length > 0) {
          for (const u of embeddedUrls) {
            out.push({
              method: toMethod(rawMethod || 'GET'),
              url: u.replace(/[.,;]+$/, ''),
              service,
              summary: summary || sheetName,
              description,
              tags,
              source: 'excel',
            })
          }
          continue
        }
        const mp = rawUrl.match(METHOD_PATH_RE)
        if (mp) {
          out.push({
            method: toMethod(mp[1]),
            url: mp[2],
            service,
            summary,
            description,
            tags,
            source: 'excel',
          })
          continue
        }
        if (rawUrl.startsWith('/')) {
          out.push({
            method: toMethod(rawMethod || 'GET'),
            url: rawUrl,
            service,
            summary,
            description,
            tags,
            source: 'excel',
          })
          continue
        }
      }

      // Fallback: scan every cell in the row for embedded http(s) URLs
      for (const v of Object.values(row)) {
        const text = String(v ?? '')
        const matches = text.match(URL_IN_TEXT_RE)
        if (matches) {
          for (const u of matches) {
            out.push({
              method: toMethod(rawMethod || 'GET'),
              url: u.replace(/[.,;]+$/, ''),
              service,
              summary: summary || sheetName,
              description,
              tags,
              source: 'excel',
            })
          }
        }
      }
    }
  }

  return dedupeCandidates(out)
}

function parseOpenApi(text: string, defaultService?: string): ImportEndpointCandidate[] {
  const doc = JSON.parse(text) as {
    servers?: Array<{ url?: string }>
    host?: string
    basePath?: string
    paths?: Record<string, Record<string, { summary?: string; description?: string; tags?: string[] }>>
  }
  const baseUrl =
    doc.servers?.[0]?.url?.replace(/\/+$/, '') ||
    (doc.host ? `https://${doc.host}${doc.basePath ?? ''}`.replace(/\/+$/, '') : '')
  const out: ImportEndpointCandidate[] = []

  for (const [p, ops] of Object.entries(doc.paths ?? {})) {
    for (const [m, op] of Object.entries(ops ?? {})) {
      const upper = m.toUpperCase()
      if (!VALID_METHODS.has(upper as HttpMethod)) continue
      const fullUrl = baseUrl ? `${baseUrl}${p.startsWith('/') ? p : `/${p}`}` : p
      out.push({
        method: upper as HttpMethod,
        url: fullUrl,
        service: defaultService || op.tags?.[0],
        summary: op.summary ?? '',
        description: op.description ?? '',
        tags: op.tags ?? [],
        source: 'openapi',
      })
    }
  }
  return dedupeCandidates(out)
}

function parsePostman(text: string, defaultService?: string): ImportEndpointCandidate[] {
  const doc = JSON.parse(text) as { info?: { name?: string }; item?: unknown[] }
  const out: ImportEndpointCandidate[] = []

  const walk = (items: unknown[], folderTags: string[]) => {
    for (const rawItem of items) {
      const item = rawItem as {
        name?: string
        item?: unknown[]
        request?: { method?: string; url?: string | { raw?: string }; description?: string }
      }
      if (Array.isArray(item.item)) {
        walk(item.item, item.name ? [...folderTags, item.name] : folderTags)
      } else if (item.request) {
        const rawUrl =
          typeof item.request.url === 'string'
            ? item.request.url
            : item.request.url?.raw ?? ''
        if (!rawUrl) continue
        out.push({
          method: toMethod(item.request.method ?? 'GET'),
          url: rawUrl,
          service: defaultService || folderTags[0] || doc.info?.name,
          summary: item.name ?? '',
          description: item.request.description ?? '',
          tags: folderTags,
          source: 'postman',
        })
      }
    }
  }

  walk(doc.item ?? [], [])
  return dedupeCandidates(out)
}

function parseHar(text: string, defaultService?: string): ImportEndpointCandidate[] {
  const doc = JSON.parse(text) as {
    log?: { entries?: Array<{ request?: { method?: string; url?: string } }> }
  }
  const out: ImportEndpointCandidate[] = []
  for (const entry of doc.log?.entries ?? []) {
    const req = entry.request
    if (!req?.url) continue
    out.push({
      method: toMethod(req.method ?? 'GET'),
      url: req.url,
      service: defaultService,
      source: 'har',
    })
  }
  return dedupeCandidates(out)
}

function parseRoutesText(text: string, defaultService?: string): ImportEndpointCandidate[] {
  const out: ImportEndpointCandidate[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^[-*]\s+/, '').replace(/`/g, '')
    if (!line || line.startsWith('#')) continue
    const mp = line.match(METHOD_PATH_RE)
    if (mp) {
      out.push({
        method: toMethod(mp[1]),
        url: mp[2].replace(/[.,;]+$/, ''),
        service: defaultService,
        source: 'routes',
      })
      continue
    }
    const urls = line.match(URL_IN_TEXT_RE)
    if (urls) {
      for (const u of urls) {
        out.push({
          method: 'GET',
          url: u.replace(/[.,;]+$/, ''),
          service: defaultService,
          source: 'routes',
        })
      }
      continue
    }
    if (line.startsWith('/')) {
      out.push({
        method: 'GET',
        url: line.split(/\s+/)[0],
        service: defaultService,
        source: 'routes',
      })
    }
  }
  return dedupeCandidates(out)
}

function dedupeCandidates(items: ImportEndpointCandidate[]): ImportEndpointCandidate[] {
  const seen = new Set<string>()
  const out: ImportEndpointCandidate[] = []
  for (const it of items) {
    const key = `${it.method}::${it.url}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(it)
  }
  return out
}

export function parseImportInput(input: ImportRequestInput): {
  format: EndpointSource
  items: ImportEndpointCandidate[]
} {
  const fmt = detectFormat(input)

  if (fmt === 'excel') {
    let buf: Buffer
    if (input.contentBase64) {
      buf = Buffer.from(input.contentBase64, 'base64')
    } else if (input.filePath) {
      const resolved = path.resolve(input.filePath)
      buf = fs.readFileSync(resolved)
    } else if (input.contentText) {
      buf = Buffer.from(input.contentText, 'utf-8')
    } else {
      throw new Error('Excel import requires filePath, contentBase64, or contentText')
    }
    return { format: 'excel', items: parseExcelBuffer(buf, input.defaultService) }
  }

  const text =
    input.contentText ??
    (input.contentBase64 ? Buffer.from(input.contentBase64, 'base64').toString('utf-8') : '') ??
    (input.filePath ? fs.readFileSync(path.resolve(input.filePath), 'utf-8') : '')
  const finalText =
    text || (input.filePath ? fs.readFileSync(path.resolve(input.filePath), 'utf-8') : '')

  if (fmt === 'openapi') return { format: 'openapi', items: parseOpenApi(finalText, input.defaultService) }
  if (fmt === 'postman') return { format: 'postman', items: parsePostman(finalText, input.defaultService) }
  if (fmt === 'har') return { format: 'har', items: parseHar(finalText, input.defaultService) }
  return { format: 'routes', items: parseRoutesText(finalText, input.defaultService) }
}
