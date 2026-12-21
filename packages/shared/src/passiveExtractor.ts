const STATIC_ASSET_RE =
  /\.(?:png|jpe?g|gif|svg|webp|ico|css|scss|less|woff2?|ttf|eot|otf|map|mp3|mp4|wav|pdf|zip|gz)(?:[?#].*)?$/i

const API_PATH_PATTERNS = [
  /["'`](\/api\/[a-zA-Z0-9_.\-/{}:$?&=]+)["'`]/g,
  /["'`]((?:\/)?(?:v[1-9]\d*|portal-[a-z0-9-]+|cms_portal|admin|auth)\/[a-zA-Z0-9_.\-/{}:$]+)["'`]/g,
  /\.(?:get|post|put|patch|delete)\(\s*["'`](\/[a-zA-Z0-9_.\-/{}:$]+)["'`]/g,
  /fetch\(\s*["'`](\/[a-zA-Z0-9_.\-/{}:$]+)["'`]/g,
]

/**
 * Passively extracts likely REST/API endpoint strings from inspected JavaScript,
 * JSON, or HTML response bodies so operators can promote them onto the API Canvas.
 */
export function extractRoutesFromJs(code: string, maxResults = 150): string[] {
  if (!code || code.length < 4) return []
  const found = new Set<string>()

  for (const baseRe of API_PATH_PATTERNS) {
    const re = new RegExp(baseRe.source, baseRe.flags)
    let match: RegExpExecArray | null
    while ((match = re.exec(code)) !== null) {
      let candidate = match[1].trim()
      if (!candidate || candidate.length < 3 || candidate.length > 180) continue
      if (candidate.startsWith('//')) continue
      if (!candidate.startsWith('/')) candidate = `/${candidate}`
      const qIdx = candidate.indexOf('?')
      if (qIdx >= 0) candidate = candidate.slice(0, qIdx)
      if (STATIC_ASSET_RE.test(candidate)) continue
      if (/[\s<>\\]/.test(candidate)) continue
      if (candidate.includes('node_modules')) continue
      found.add(candidate.replace(/\/+/g, '/'))
      if (found.size >= maxResults) return Array.from(found).sort()
    }
  }

  return Array.from(found).sort()
}
