import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const API_BASE = (process.env.APILENS_URL || 'http://127.0.0.1:4310').replace(/\/+$/, '')

async function apiJson<T = unknown>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  })
  const text = await res.text()
  if (!res.ok) {
    throw new Error(`API-Lens HTTP ${res.status}: ${text}`)
  }
  return JSON.parse(text) as T
}

const server = new McpServer({
  name: 'api-lens',
  version: '1.0.0',
})

// Resources
server.resource('map-summary', 'apilens://map/summary', async (uri) => {
  const data = await apiJson('/api/map/summary')
  return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] }
})

server.resource('map-endpoints', 'apilens://map/endpoints', async (uri) => {
  const data = await apiJson('/api/endpoints')
  return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] }
})

server.resource('session-current', 'apilens://session/current', async (uri) => {
  const data = await apiJson('/api/governance')
  return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] }
})

server.resource('auth-profiles', 'apilens://profiles', async (uri) => {
  const data = await apiJson('/api/profiles')
  return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] }
})

server.resource('notes-board', 'apilens://notes', async (uri) => {
  const data = await apiJson('/api/notes')
  return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] }
})

server.resource('reports-list', 'apilens://reports', async (uri) => {
  const data = await apiJson('/api/reports')
  return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] }
})

// Tools
server.tool(
  'send_request',
  'Send a governed HTTP request through API-Lens so it visualizes live on the Canvas and respects Scope Guard / Approval Queue / Auth Vault.',
  {
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']),
    url: z.string(),
    profile: z.string().optional().default('anon'),
    agentId: z.string().optional().default('mcp-agent'),
    intent: z.string().describe('Short explanation of why you are calling this API'),
    headers: z.record(z.string()).optional(),
    body: z.string().optional(),
    parentTraceId: z.string().optional(),
    hypothesisId: z.string().optional(),
  },
  async (args) => {
    const trace = await apiJson<Record<string, any>>('/api/requests/send', {
      method: 'POST',
      body: JSON.stringify(args),
    })
    const compact = {
      traceId: trace.id,
      endpointId: trace.endpointId,
      state: trace.state,
      statusCode: trace.statusCode,
      durationMs: trace.durationMs,
      sizeBytes: trace.sizeBytes,
      contentType: trace.contentType,
      errorMessage: trace.errorMessage,
      extractedRoutesCount: Array.isArray(trace.extractedRoutes) ? trace.extractedRoutes.length : 0,
      extractedRoutesPreview: Array.isArray(trace.extractedRoutes) ? trace.extractedRoutes.slice(0, 15) : [],
      bodyPreview: typeof trace.responseBody === 'string' ? trace.responseBody.slice(0, 2000) : '',
    }
    return { content: [{ type: 'text', text: JSON.stringify(compact, null, 2) }] }
  }
)

server.tool(
  'compare_responses',
  'Compute structural JSON diff and status/size similarity between two captured traces.',
  {
    traceA: z.string(),
    traceB: z.string(),
  },
  async ({ traceA, traceB }) => {
    const diff = await apiJson(`/api/traces/diff?a=${encodeURIComponent(traceA)}&b=${encodeURIComponent(traceB)}`)
    return { content: [{ type: 'text', text: JSON.stringify(diff, null, 2) }] }
  }
)

server.tool(
  'import_file',
  'Import APIs from an Excel (.xlsx/.xls/.csv), OpenAPI, Postman, HAR, or routes text file onto the live API Canvas.',
  {
    filePath: z.string(),
    format: z.enum(['auto', 'excel', 'openapi', 'postman', 'har', 'routes']).optional().default('auto'),
    defaultService: z.string().optional(),
  },
  async (args) => {
    const res = await apiJson('/api/import', {
      method: 'POST',
      body: JSON.stringify(args),
    })
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'bulk_upsert_endpoints',
  'Add or update multiple endpoints onto the shared AssetGraph (e.g., extracted by AI from a document or spreadsheet).',
  {
    endpoints: z.array(
      z.object({
        method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']),
        url: z.string(),
        service: z.string().optional(),
        summary: z.string().optional(),
        description: z.string().optional(),
        tags: z.array(z.string()).optional(),
      })
    ),
  },
  async (args) => {
    const res = await apiJson('/api/import', {
      method: 'POST',
      body: JSON.stringify(args),
    })
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'map_link_dependency',
  'Link two endpoints on the API Canvas to show data dependency (consumes_id_from).',
  {
    sourceEndpointId: z.string(),
    targetEndpointId: z.string(),
    jsonPathSource: z.string().optional(),
    paramTarget: z.string().optional(),
    note: z.string().optional(),
  },
  async (args) => {
    const res = await apiJson('/api/edges', {
      method: 'POST',
      body: JSON.stringify(args),
    })
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'log_hypothesis',
  'Create or update a testing hypothesis on the AI TraceGraph so the operator sees your reasoning live.',
  {
    statement: z.string(),
    endpointId: z.string().optional(),
    status: z.enum(['open', 'confirmed', 'rejected', 'needs_review']).optional(),
    agentId: z.string().optional().default('mcp-agent'),
  },
  async (args) => {
    const res = await apiJson('/api/hypotheses', {
      method: 'POST',
      body: JSON.stringify(args),
    })
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'record_observation',
  'Record an evidence-bound observation linked to real trace IDs.',
  {
    endpointId: z.string(),
    title: z.string(),
    severity: z.enum(['info', 'low', 'medium', 'high']),
    traceIds: z.array(z.string()).min(1),
    summary: z.string(),
    hypothesisId: z.string().optional(),
  },
  async (args) => {
    const res = await apiJson('/api/observations', {
      method: 'POST',
      body: JSON.stringify(args),
    })
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'get_endpoint_detail',
  'Fetch normalized schema, auth matrix, and recent traces for a specific endpoint.',
  { endpointId: z.string() },
  async ({ endpointId }) => {
    const res = await apiJson(`/api/endpoints/${encodeURIComponent(endpointId)}`)
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'get_trace_detail',
  'Fetch full request/response details (respecting redaction) for a captured trace ID.',
  { traceId: z.string() },
  async ({ traceId }) => {
    const res = await apiJson(`/api/traces/${encodeURIComponent(traceId)}`)
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'list_notes',
  'List all collaborative sticky notes and brainstorm connections (human + AI), optionally filtered by endpointId.',
  { endpointId: z.string().optional() },
  async ({ endpointId }) => {
    const qs = endpointId ? `?endpointId=${encodeURIComponent(endpointId)}` : ''
    const res = await apiJson(`/api/notes${qs}`)
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'take_note',
  'Create or update a sticky note on an API endpoint or the Brainstorm infinite canvas so humans and AI share context.',
  {
    id: z.string().optional().describe('Provide existing note ID to update it'),
    endpointId: z.string().optional().describe('Optional linked endpoint ID'),
    traceId: z.string().optional().describe('Optional linked trace ID'),
    title: z.string(),
    content: z.string(),
    color: z.enum(['yellow', 'mint', 'pink', 'sky', 'peach', 'lavender']).optional().default('yellow'),
    tags: z.array(z.string()).optional(),
    agentId: z.string().optional().default('mcp-agent'),
    pinned: z.boolean().optional(),
    posX: z.number().optional(),
    posY: z.number().optional(),
  },
  async (args) => {
    const payload = {
      id: args.id,
      endpointId: args.endpointId ?? null,
      traceId: args.traceId ?? null,
      title: args.title,
      content: args.content,
      color: args.color,
      tags: args.tags ?? [],
      authorKind: 'ai',
      authorName: args.agentId || 'mcp-agent',
      pinned: args.pinned ?? false,
      posX: args.posX,
      posY: args.posY,
    }
    const res = await apiJson('/api/notes', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'connect_notes',
  'Connect two sticky notes on the Brainstorm Board with a labeled arrow ("connecting the dots").',
  {
    sourceNoteId: z.string(),
    targetNoteId: z.string(),
    label: z.string(),
    color: z.string().optional().default('#1e293b'),
    agentId: z.string().optional().default('mcp-agent'),
  },
  async (args) => {
    const res = await apiJson('/api/note-links', {
      method: 'POST',
      body: JSON.stringify({
        sourceNoteId: args.sourceNoteId,
        targetNoteId: args.targetNoteId,
        label: args.label,
        color: args.color,
        authorKind: 'ai',
        authorName: args.agentId || 'mcp-agent',
      }),
    })
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'delete_note',
  'Delete a sticky note and its connecting arrows from the Brainstorm Board.',
  { noteId: z.string() },
  async ({ noteId }) => {
    const res = await apiJson(`/api/notes/${encodeURIComponent(noteId)}`, { method: 'DELETE' })
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'unlink_notes',
  'Delete a connecting arrow between two sticky notes.',
  { linkId: z.string() },
  async ({ linkId }) => {
    const res = await apiJson(`/api/note-links/${encodeURIComponent(linkId)}`, { method: 'DELETE' })
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'get_project_store',
  'Get the status and directory path of the standardized <projectRoot>/.apilens/ folder synced with the UI.',
  {},
  async () => {
    const res = await apiJson('/api/workspace/store-status')
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'init_project_store',
  'Initialize the standardized <projectRoot>/.apilens/ folder (endpoints, notes, findings, traces, reports) and enable two-way live sync.',
  {},
  async () => {
    const res = await apiJson('/api/workspace/init-store', { method: 'POST', body: '{}' })
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'reply_to_note',
  'Post a concise AI answer or counter-argument directly into an existing Sticky Note Q&A thread.',
  {
    noteId: z.string(),
    content: z.string().describe('Concise Vietnamese answer or phản biện (3-5 short bullets)'),
    agentId: z.string().optional().default('mcp-agent'),
  },
  async ({ noteId, content, agentId }) => {
    const res = await apiJson(`/api/notes/${encodeURIComponent(noteId)}/reply`, {
      method: 'POST',
      body: JSON.stringify({
        content,
        authorKind: 'ai',
        authorName: agentId || 'mcp-agent',
        role: 'answer',
      }),
    })
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'classify_endpoints',
  'Classify, de-noise, and tag security vulnerabilities on endpoints (custom categories, priority, vulnStatus: none|suspected|confirmed, and custom/predefined vulnType).',
  {
    updates: z.array(
      z.object({
        endpointId: z.string(),
        category: z.string().optional(),
        priority: z.enum(['critical', 'high', 'medium', 'low', 'noise']).optional(),
        vulnStatus: z.enum(['none', 'suspected', 'confirmed']).optional(),
        vulnType: z.string().optional().describe('e.g. IDOR / BOLA, Broken Auth, Info Leak, Privilege Escalation, or any custom label'),
        tags: z.array(z.string()).optional(),
      })
    ).min(1),
  },
  async ({ updates }) => {
    const res = await apiJson('/api/endpoints/classify', {
      method: 'POST',
      body: JSON.stringify({ updates }),
    })
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'query_project_db',
  'Token-optimized indexed SQLite query tool: pull ONLY compact filtered rows from endpoints, notes, traces, findings, hypotheses, or reports (~90% fewer tokens than dumping files).',
  {
    table: z.enum(['endpoints', 'notes', 'traces', 'findings', 'hypotheses', 'reports']),
    service: z.string().optional(),
    category: z.string().optional(),
    priority: z.string().optional(),
    vulnOnly: z.boolean().optional(),
    vulnType: z.string().optional(),
    authorKind: z.enum(['human', 'ai']).optional(),
    search: z.string().optional(),
    limit: z.number().int().min(1).max(100).optional().default(30),
  },
  async (args) => {
    const res = await apiJson('/api/query', {
      method: 'POST',
      body: JSON.stringify(args),
    })
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'list_reports',
  'List Markdown reports (compact metadata only — low token cost), optionally filtered by severity or status.',
  {
    severity: z.enum(['critical', 'high', 'medium', 'low', 'info']).optional(),
    status: z.enum(['draft', 'review', 'confirmed', 'fixed']).optional(),
  },
  async ({ severity, status }) => {
    const res = await apiJson<{ reports: Array<Record<string, any>>; dir: string }>('/api/reports')
    const items = (res.reports || [])
      .filter((r) => (!severity || r.severity === severity) && (!status || r.status === status))
      .map((r) => ({
        id: r.id,
        filename: r.filename,
        title: r.title,
        severity: r.severity,
        status: r.status,
        endpointId: r.endpointId,
        tags: r.tags,
        authorName: r.authorName,
        updatedAt: r.updatedAt,
      }))
    return { content: [{ type: 'text', text: JSON.stringify({ dir: res.dir, reports: items }, null, 2) }] }
  }
)

server.tool(
  'get_report',
  'Read the full Markdown content and metadata of a single report by ID.',
  { id: z.string() },
  async ({ id }) => {
    const res = await apiJson(`/api/reports/${encodeURIComponent(id)}`)
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'upsert_report',
  'Create or update a Markdown report saved in .apilens/reports/<id>.md (synced live to the Reports tab).',
  {
    id: z.string().optional().describe('Provide existing report ID to update'),
    title: z.string(),
    severity: z.enum(['critical', 'high', 'medium', 'low', 'info']).default('medium'),
    status: z.enum(['draft', 'review', 'confirmed', 'fixed']).optional().default('draft'),
    endpointId: z.string().optional().nullable(),
    traceIds: z.array(z.string()).optional().describe('Optional linked HTTP trace IDs used as evidence'),
    tags: z.array(z.string()).optional(),
    content: z.string().describe('Full Markdown body'),
    agentId: z.string().optional().default('mcp-agent'),
  },
  async (args) => {
    const res = await apiJson('/api/reports', {
      method: 'POST',
      body: JSON.stringify({
        id: args.id,
        title: args.title,
        severity: args.severity,
        status: args.status,
        endpointId: args.endpointId ?? null,
        traceIds: args.traceIds ?? [],
        tags: args.tags ?? [],
        content: args.content,
        authorKind: 'ai',
        authorName: args.agentId || 'mcp-agent',
      }),
    })
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'set_report_severity',
  'Quickly adjust a report severity level (critical|high|medium|low|info) and optionally status in a single call.',
  {
    id: z.string(),
    severity: z.enum(['critical', 'high', 'medium', 'low', 'info']),
    status: z.enum(['draft', 'review', 'confirmed', 'fixed']).optional(),
    agentId: z.string().optional().default('mcp-agent'),
  },
  async ({ id, severity, status, agentId }) => {
    const payload: Record<string, unknown> = {
      severity,
      authorKind: 'ai',
      authorName: agentId || 'mcp-agent',
    }
    if (status) payload.status = status
    const res = await apiJson(`/api/reports/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    })
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

server.tool(
  'delete_report',
  'Delete a Markdown report by ID.',
  { id: z.string() },
  async ({ id }) => {
    const res = await apiJson(`/api/reports/${encodeURIComponent(id)}`, { method: 'DELETE' })
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }
)

async function main() {
  const transport = new StdioServerTransport()
  await server.connect(transport)
}

main().catch((err) => {
  console.error('[API-Lens MCP] Fatal:', err)
  process.exit(1)
})
