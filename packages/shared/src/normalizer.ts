const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HEX_HASH_RE = /^[0-9a-f]{16,}$/i
const NUMERIC_ID_RE = /^\d+$/
const CODE_ID_RE = /^[A-Z]{2,8}[-_]\d{2,}([-_][A-Z0-9]+)*$/i
const VERSION_RE = /^v\d+(\.\d+)?$/i

/**
 * Normalizes dynamic path segments into stable placeholders so repeated calls
 * like /users/101 and /users/102 collapse cleanly into /users/{id}.
 */
export function normalizePath(rawUrlOrPath: string): string {
  let pathname = rawUrlOrPath.trim()
  try {
    if (/^https?:\/\//i.test(pathname)) {
      pathname = new URL(pathname).pathname
    }
  } catch {
    // Keep as raw path
  }

  const qIdx = pathname.indexOf('?')
  if (qIdx >= 0) pathname = pathname.slice(0, qIdx)
  const hIdx = pathname.indexOf('#')
  if (hIdx >= 0) pathname = pathname.slice(0, hIdx)

  if (!pathname.startsWith('/')) pathname = `/${pathname}`
  pathname = pathname.replace(/\/+/g, '/')
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1)
  }

  const segments = pathname.split('/').filter(Boolean)
  const normalized = segments.map((seg) => {
    if (seg.startsWith('{') && seg.endsWith('}')) return seg
    if (seg.startsWith(':') && seg.length > 1) return `{${seg.slice(1)}}`
    if (UUID_RE.test(seg)) return '{uuid}'
    if (HEX_HASH_RE.test(seg)) return '{hash}'
    if (NUMERIC_ID_RE.test(seg)) return '{id}'
    if (CODE_ID_RE.test(seg)) return '{code}'
    return seg
  })

  return normalized.length === 0 ? '/' : `/${normalized.join('/')}`
}

export interface EndpointClassification {
  host: string
  service: string
  resourceGroup: string
  normalizedPath: string
  displayLabel: string
}

/**
 * Scientifically classifies any URL/path into host -> service -> resourceGroup -> normalizedPath.
 * Handles common patterns such as /api/<service>/v1/<resource>/..., /<service>/<resource>/...
 */
export function classifyEndpoint(rawUrlOrPath: string, explicitService?: string): EndpointClassification {
  let host = 'local'
  let pathname = rawUrlOrPath.trim()
  try {
    if (/^https?:\/\//i.test(pathname)) {
      const u = new URL(pathname)
      host = u.host
      pathname = u.pathname
    }
  } catch {
    // Keep raw
  }

  const normalizedPath = normalizePath(pathname)
  const parts = normalizedPath.split('/').filter(Boolean)
  let start = 0
  if (parts[0]?.toLowerCase() === 'api') start = 1

  let service = explicitService?.trim() || ''
  if (!service) {
    if (parts[start] && !VERSION_RE.test(parts[start]) && !parts[start].startsWith('{')) {
      service = parts[start]
      start += 1
    } else if (host && host !== 'local') {
      service = host.split(':')[0]
    } else {
      service = 'default'
    }
  } else if (parts[start]?.toLowerCase() === service.toLowerCase()) {
    start += 1
  }

  if (parts[start] && VERSION_RE.test(parts[start])) {
    start += 1
  }

  const resourceCandidate = parts[start]
  const resourceGroup =
    resourceCandidate && !resourceCandidate.startsWith('{') ? resourceCandidate : 'root'

  const shortTail = parts.slice(Math.max(0, start)).join('/')
  const displayLabel = shortTail ? `/${shortTail}` : normalizedPath

  return {
    host,
    service: sanitizeSlug(service) || 'default',
    resourceGroup: sanitizeSlug(resourceGroup) || 'root',
    normalizedPath,
    displayLabel,
  }
}

export function sanitizeSlug(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function makeEndpointId(service: string, method: string, normalizedPath: string): string {
  return `${sanitizeSlug(service)}::${method.toUpperCase()}::${normalizedPath}`
}
