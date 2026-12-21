const SENSITIVE_HEADER_RE = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token)$/i
const JWT_RE = /eyJ[a-zA-Z0-9_-]{8,}\.eyJ[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{6,}/g
const SECRET_JSON_RE = /("(?:password|passwd|secret|client_secret|access_token|refresh_token|id_token|apiKey|api_key|token)"\s*:\s*")([^"]{3,})(")/gi

export function redactHeaders(
  headers: Record<string, string>,
  enabled: boolean
): Record<string, string> {
  if (!enabled) return headers
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers || {})) {
    if (SENSITIVE_HEADER_RE.test(k)) {
      const prefix = v.split(' ')[0]
      out[k] = prefix && /^(Bearer|Basic)$/i.test(prefix) ? `${prefix} [REDACTED]` : '[REDACTED]'
    } else {
      out[k] = v.replace(JWT_RE, '[JWT_REDACTED]')
    }
  }
  return out
}

export function redactText(text: string, enabled: boolean): string {
  if (!enabled || !text) return text
  return text
    .replace(JWT_RE, '[JWT_REDACTED]')
    .replace(SECRET_JSON_RE, '$1[REDACTED]$3')
}

export function decodeJwtPreview(tokenOrHeader: string): Record<string, unknown> | null {
  const m = tokenOrHeader.match(/eyJ[a-zA-Z0-9_-]+\.eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]*/)
  if (!m) return null
  const parts = m[0].split('.')
  if (parts.length < 2) return null
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
    const json =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf-8')
    return JSON.parse(json) as Record<string, unknown>
  } catch {
    return null
  }
}
