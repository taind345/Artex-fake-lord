import type { DiffResult, TraceRecord } from './types.js'

function flattenJson(
  value: unknown,
  prefix = '$',
  out: Record<string, unknown> = {},
  depth = 0
): Record<string, unknown> {
  if (depth > 6) {
    out[prefix] = value
    return out
  }
  if (value === null || typeof value !== 'object') {
    out[prefix] = value
    return out
  }
  if (Array.isArray(value)) {
    out[`${prefix}.length`] = value.length
    const limit = Math.min(value.length, 20)
    for (let i = 0; i < limit; i++) {
      flattenJson(value[i], `${prefix}[${i}]`, out, depth + 1)
    }
    return out
  }
  const entries = Object.entries(value as Record<string, unknown>)
  const limit = Math.min(entries.length, 100)
  for (let i = 0; i < limit; i++) {
    const [k, v] = entries[i]
    flattenJson(v, `${prefix}.${k}`, out, depth + 1)
  }
  return out
}

function tryParseJson(text: string): { ok: true; data: unknown } | { ok: false } {
  const trimmed = text.trim()
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return { ok: false }
  try {
    return { ok: true, data: JSON.parse(trimmed) }
  } catch {
    return { ok: false }
  }
}

export function computeResponseDiff(a: TraceRecord, b: TraceRecord): DiffResult {
  const headerDiffs: Array<{ key: string; from?: string; to?: string }> = []
  const hKeys = new Set([
    ...Object.keys(a.responseHeaders || {}),
    ...Object.keys(b.responseHeaders || {}),
  ])
  for (const key of hKeys) {
    const va = a.responseHeaders?.[key]
    const vb = b.responseHeaders?.[key]
    if (va !== vb) headerDiffs.push({ key, from: va, to: vb })
  }

  const parsedA = tryParseJson(a.responseBody)
  const parsedB = tryParseJson(b.responseBody)

  if (parsedA.ok && parsedB.ok) {
    const flatA = flattenJson(parsedA.data)
    const flatB = flattenJson(parsedB.data)
    const allKeys = new Set([...Object.keys(flatA), ...Object.keys(flatB)])
    const added: Array<{ path: string; value: unknown }> = []
    const removed: Array<{ path: string; value: unknown }> = []
    const changed: Array<{ path: string; from: unknown; to: unknown }> = []
    let sameCount = 0

    for (const k of allKeys) {
      const inA = k in flatA
      const inB = k in flatB
      if (inA && !inB) {
        removed.push({ path: k, value: flatA[k] })
      } else if (!inA && inB) {
        added.push({ path: k, value: flatB[k] })
      } else if (JSON.stringify(flatA[k]) !== JSON.stringify(flatB[k])) {
        changed.push({ path: k, from: flatA[k], to: flatB[k] })
      } else {
        sameCount += 1
      }
    }

    const total = Math.max(1, allKeys.size)
    return {
      traceAId: a.id,
      traceBId: b.id,
      statusA: a.statusCode,
      statusB: b.statusCode,
      sizeA: a.sizeBytes,
      sizeB: b.sizeBytes,
      similarity: Math.round((sameCount / total) * 100),
      isJson: true,
      added: added.slice(0, 80),
      removed: removed.slice(0, 80),
      changed: changed.slice(0, 80),
      headerDiffs: headerDiffs.slice(0, 40),
    }
  }

  const exactMatch = a.bodyHash && b.bodyHash && a.bodyHash === b.bodyHash
  const maxLen = Math.max(1, a.sizeBytes, b.sizeBytes)
  const sizeRatio = 1 - Math.abs(a.sizeBytes - b.sizeBytes) / maxLen
  const similarity = exactMatch ? 100 : Math.round(Math.max(0, sizeRatio) * 100)

  return {
    traceAId: a.id,
    traceBId: b.id,
    statusA: a.statusCode,
    statusB: b.statusCode,
    sizeA: a.sizeBytes,
    sizeB: b.sizeBytes,
    similarity,
    isJson: false,
    added: [],
    removed: [],
    changed: exactMatch
      ? []
      : [{ path: '$raw', from: a.responseBody.slice(0, 300), to: b.responseBody.slice(0, 300) }],
    headerDiffs: headerDiffs.slice(0, 40),
  }
}
