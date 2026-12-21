#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'

const API_BASE = (process.env.APILENS_URL || 'http://127.0.0.1:4310').replace(/\/+$/, '')

function parseFlags(args: string[]): { positional: string[]; flags: Record<string, string[]>; bools: Set<string> } {
  const positional: string[] = []
  const flags: Record<string, string[]> = {}
  const bools = new Set<string>()
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a.startsWith('--')) {
      const key = a.slice(2)
      const next = args[i + 1]
      if (next !== undefined && !next.startsWith('-')) {
        ;(flags[key] ??= []).push(next)
        i += 1
      } else {
        bools.add(key)
      }
    } else if (a === '-H' || a === '-d') {
      const key = a.slice(1)
      const next = args[i + 1]
      if (next !== undefined) {
        ;(flags[key] ??= []).push(next)
        i += 1
      }
    } else {
      positional.push(a)
    }
  }
  return { positional, flags, bools }
}

async function reqJson(urlPath: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`${API_BASE}${urlPath}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  })
  const text = await res.text()
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${text}`)
  }
  return text ? JSON.parse(text) : {}
}

function usage() {
  console.log(`API-Lens CLI (Native for OpenCode, DeepSeek & Terminal Agents)
Base URL: ${API_BASE} (override via APILENS_URL)

Commands:
  status
  map summary
  map list [--service <name>]
  map endpoint <endpointId>
  import <filePath> [--format auto|excel|openapi|postman|har|routes] [--service <name>]
  req <METHOD> <URL> [--profile <name>] [--agent <name>] [--intent "..."] [--parent <traceId>] [--hypothesis <id>] [-H "K: V"] [-d '<bodyJson>']
  diff <traceA> <traceB>
  hypothesis "<statement>" [--endpoint <id>] [--agent <name>]
  observe --endpoint <id> --title "..." --severity <info|low|medium|high> --traces <id1,id2> --summary "..."
  note list [--endpoint <id>]
  note add --title "..." --content "..." [--endpoint <id>] [--color yellow|mint|pink|sky|peach|lavender] [--tags "a,b"] [--agent <name>]
  note link <sourceNoteId> <targetNoteId> --label "..." [--agent <name>]
  note delete <noteId>
  export --format md|http [--out <file>]`)
}

async function main() {
  const raw = process.argv.slice(2)
  if (raw.length === 0 || raw[0] === '--help' || raw[0] === '-h') {
    usage()
    return
  }

  const cmd = raw[0]
  const sub = raw[1]
  const { positional, flags } = parseFlags(raw.slice(1))

  if (cmd === 'status') {
    const health = await reqJson('/api/health')
    const summary = await reqJson('/api/map/summary')
    console.log(JSON.stringify({ health, ...summary }, null, 2))
    return
  }

  if (cmd === 'map') {
    if (sub === 'summary' || !sub) {
      console.log(JSON.stringify(await reqJson('/api/map/summary'), null, 2))
      return
    }
    if (sub === 'list') {
      const svc = flags.service?.[0]
      const qs = svc ? `?service=${encodeURIComponent(svc)}` : ''
      console.log(JSON.stringify(await reqJson(`/api/endpoints${qs}`), null, 2))
      return
    }
    if (sub === 'endpoint') {
      const id = positional[1]
      if (!id) throw new Error('Usage: apilens map endpoint <endpointId>')
      console.log(JSON.stringify(await reqJson(`/api/endpoints/${encodeURIComponent(id)}`), null, 2))
      return
    }
  }

  if (cmd === 'import') {
    const filePath = positional[0]
    if (!filePath) throw new Error('Usage: apilens import <filePath> [--format auto|excel|openapi|postman|har|routes] [--service <name>]')
    const res = await reqJson('/api/import', {
      method: 'POST',
      body: JSON.stringify({
        filePath: path.resolve(filePath),
        format: flags.format?.[0] || 'auto',
        defaultService: flags.service?.[0],
      }),
    })
    console.log(JSON.stringify(res, null, 2))
    return
  }

  if (cmd === 'req') {
    const method = (positional[0] || 'GET').toUpperCase()
    const url = positional[1]
    if (!url) throw new Error('Usage: apilens req <METHOD> <URL> [--profile <name>] [--agent <name>] [--intent "..."]')
    const headers: Record<string, string> = {}
    for (const h of flags.H ?? []) {
      const idx = h.indexOf(':')
      if (idx > 0) headers[h.slice(0, idx).trim()] = h.slice(idx + 1).trim()
    }
    const res = await reqJson('/api/requests/send', {
      method: 'POST',
      body: JSON.stringify({
        method,
        url,
        profile: flags.profile?.[0] || 'anon',
        agentId: flags.agent?.[0] || process.env.APILENS_AGENT || 'terminal-ai',
        intent: flags.intent?.[0] || `${method} ${url}`,
        headers,
        body: flags.d?.[0],
        parentTraceId: flags.parent?.[0],
        hypothesisId: flags.hypothesis?.[0],
      }),
    })
    console.log(JSON.stringify(res, null, 2))
    return
  }

  if (cmd === 'diff') {
    const a = positional[0]
    const b = positional[1]
    if (!a || !b) throw new Error('Usage: apilens diff <traceA> <traceB>')
    console.log(JSON.stringify(await reqJson(`/api/traces/diff?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`), null, 2))
    return
  }

  if (cmd === 'hypothesis') {
    const statement = positional[0]
    if (!statement) throw new Error('Usage: apilens hypothesis "<statement>" [--endpoint <id>]')
    console.log(
      JSON.stringify(
        await reqJson('/api/hypotheses', {
          method: 'POST',
          body: JSON.stringify({
            statement,
            endpointId: flags.endpoint?.[0] ?? null,
            agentId: flags.agent?.[0] || 'terminal-ai',
          }),
        }),
        null,
        2
      )
    )
    return
  }

  if (cmd === 'observe') {
    const endpointId = flags.endpoint?.[0]
    const title = flags.title?.[0]
    const severity = flags.severity?.[0] || 'info'
    const traceIds = (flags.traces?.[0] || '').split(',').map((s) => s.trim()).filter(Boolean)
    const summary = flags.summary?.[0] || ''
    if (!endpointId || !title || traceIds.length === 0) {
      throw new Error('Usage: apilens observe --endpoint <id> --title "..." --severity <info|low|medium|high> --traces <id1,id2> --summary "..."')
    }
    console.log(
      JSON.stringify(
        await reqJson('/api/observations', {
          method: 'POST',
          body: JSON.stringify({ endpointId, title, severity, traceIds, summary }),
        }),
        null,
        2
      )
    )
    return
  }

  if (cmd === 'note') {
    if (sub === 'list' || !sub) {
      const ep = flags.endpoint?.[0]
      const qs = ep ? `?endpointId=${encodeURIComponent(ep)}` : ''
      console.log(JSON.stringify(await reqJson(`/api/notes${qs}`), null, 2))
      return
    }
    if (sub === 'add') {
      const title = flags.title?.[0] || ''
      const content = flags.content?.[0] || ''
      if (!title && !content) {
        throw new Error('Usage: apilens note add --title "..." --content "..." [--endpoint <id>] [--color yellow|mint|pink|sky|peach|lavender] [--tags "a,b"] [--agent <name>]')
      }
      const tags = (flags.tags?.[0] || '').split(',').map((s) => s.trim()).filter(Boolean)
      const res = await reqJson('/api/notes', {
        method: 'POST',
        body: JSON.stringify({
          title,
          content,
          endpointId: flags.endpoint?.[0] ?? null,
          color: flags.color?.[0] || 'yellow',
          tags,
          authorKind: 'ai',
          authorName: flags.agent?.[0] || process.env.APILENS_AGENT || 'terminal-ai',
        }),
      })
      console.log(JSON.stringify(res, null, 2))
      return
    }
    if (sub === 'link') {
      const sourceNoteId = positional[1]
      const targetNoteId = positional[2]
      const label = flags.label?.[0] || 'relates to'
      if (!sourceNoteId || !targetNoteId) {
        throw new Error('Usage: apilens note link <sourceNoteId> <targetNoteId> --label "..." [--agent <name>]')
      }
      const res = await reqJson('/api/note-links', {
        method: 'POST',
        body: JSON.stringify({
          sourceNoteId,
          targetNoteId,
          label,
          authorKind: 'ai',
          authorName: flags.agent?.[0] || process.env.APILENS_AGENT || 'terminal-ai',
        }),
      })
      console.log(JSON.stringify(res, null, 2))
      return
    }
    if (sub === 'delete') {
      const noteId = positional[1]
      if (!noteId) throw new Error('Usage: apilens note delete <noteId>')
      console.log(JSON.stringify(await reqJson(`/api/notes/${encodeURIComponent(noteId)}`, { method: 'DELETE' }), null, 2))
      return
    }
  }

  if (cmd === 'export') {
    const fmt = flags.format?.[0] || 'md'
    const endpoint = fmt === 'http' ? '/api/export/http' : '/api/export/markdown'
    const res = await fetch(`${API_BASE}${endpoint}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const text = await res.text()
    const out = flags.out?.[0]
    if (out) {
      fs.writeFileSync(path.resolve(out), text, 'utf-8')
      console.log(`Exported to ${path.resolve(out)}`)
    } else {
      process.stdout.write(text)
    }
    return
  }

  usage()
  process.exitCode = 1
}

main().catch((err) => {
  console.error('[apilens]', err instanceof Error ? err.message : String(err))
  process.exit(1)
})
