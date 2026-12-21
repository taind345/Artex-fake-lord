import { useState, useEffect, useMemo } from 'react'
import {
  ArrowRight,
  Bot,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  EyeOff,
  Loader2,
  MessageSquareText,
  Pencil,
  Pin,
  Play,
  Plus,
  Send,
  Sparkles,
  StickyNote,
  Target,
  Trash2,
  User,
  X,
} from 'lucide-react'
import { decodeJwtPreview, type ApiNote, type HttpMethod, type NoteColor, type TraceRecord } from '@apilens/shared'
import { useLensStore } from '../stores/useLensStore.js'

type DrawerTab = 'overview' | 'notes' | 'repeater' | 'response' | 'traces'

export const NOTE_COLOR_META: Record<NoteColor, { bg: string; swatch: string; label: string }> = {
  yellow: { bg: '#fef9c3', swatch: '#fde047', label: 'Vàng' },
  mint: { bg: '#dcfce7', swatch: '#86efac', label: 'Bạc hà' },
  pink: { bg: '#fce7f3', swatch: '#f9a8d4', label: 'Hồng' },
  sky: { bg: '#e0f2fe', swatch: '#7dd3fc', label: 'Xanh trời' },
  peach: { bg: '#ffedd5', swatch: '#fdba74', label: 'Đào' },
  lavender: { bg: '#f3e8ff', swatch: '#d8b4fe', label: 'Oải hương' },
}

const NOTE_COLORS = Object.keys(NOTE_COLOR_META) as NoteColor[]

function formatBody(text: string, contentType: string): { formatted: string; isJson: boolean; isJs: boolean } {
  const ct = contentType.toLowerCase()
  const isJs = ct.includes('javascript') || ct.includes('ecmascript') || ct.includes('text/html')
  const trimmed = text.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return { formatted: JSON.stringify(JSON.parse(trimmed), null, 2), isJson: true, isJs: false }
    } catch {}
  }
  return { formatted: text, isJson: false, isJs }
}

const HTTP_REASONS: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  204: 'No Content',
  301: 'Moved Permanently',
  302: 'Found',
  304: 'Not Modified',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
}

function buildRawHttpRequest(opts: {
  method: string
  url: string
  headers: Record<string, string>
  body?: string
  profileHint?: string
}): string {
  let host = ''
  let pathAndQuery = opts.url || '/'
  try {
    const u = new URL(opts.url)
    host = u.host
    pathAndQuery = `${u.pathname || '/'}${u.search || ''}`
  } catch {}
  const lines: string[] = [`${(opts.method || 'GET').toUpperCase()} ${pathAndQuery} HTTP/1.1`]
  const hasHost = Object.keys(opts.headers).some((k) => k.toLowerCase() === 'host')
  if (host && !hasHost) lines.push(`Host: ${host}`)
  for (const [k, v] of Object.entries(opts.headers)) {
    lines.push(`${k}: ${v}`)
  }
  const hasAuth = Object.keys(opts.headers).some((k) => {
    const lk = k.toLowerCase()
    return lk === 'authorization' || lk === 'cookie'
  })
  if (opts.profileHint && opts.profileHint !== 'anon' && !hasAuth) {
    lines.push(`Authorization: Bearer <${opts.profileHint.toUpperCase()}_TOKEN>`)
  }
  if (opts.body && opts.body.length > 0) {
    lines.push('', opts.body)
  }
  return lines.join('\n')
}

function buildRawHttpResponse(tr: TraceRecord, prettyBody: string): string {
  const status = tr.statusCode || 0
  const reason = HTTP_REASONS[status] || tr.state || ''
  const lines: string[] = [`HTTP/1.1 ${status} ${reason}`.trim()]
  for (const [k, v] of Object.entries(tr.responseHeaders || {})) {
    lines.push(`${k}: ${v}`)
  }
  lines.push('')
  if (prettyBody) {
    lines.push(prettyBody)
  } else if (tr.sizeBytes > 0) {
    lines.push(`(body chưa lưu đầy đủ trong summary — size gốc: ${tr.sizeBytes}B)`)
  } else {
    lines.push('(empty body)')
  }
  return lines.join('\n')
}

function buildCurlCommand(opts: {
  method: string
  url: string
  headers: Record<string, string>
  body?: string
}): string {
  const parts = [`curl -i -sS -X ${(opts.method || 'GET').toUpperCase()} "${opts.url}"`]
  for (const [k, v] of Object.entries(opts.headers || {})) {
    parts.push(`-H "${k}: ${String(v).replace(/"/g, '\\"')}"`)
  }
  if (opts.body && opts.body.length > 0) {
    parts.push(`-d '${opts.body.replace(/'/g, "'\\''")}'`)
  }
  return parts.join(' \\\n  ')
}

export function EndpointDrawer() {
  const {
    endpoints,
    traces,
    profiles,
    notes: allNotes,
    selectedEndpointId,
    selectedTraceId,
    activeTab,
    selectEndpoint,
    updateEndpoint,
    sendManualRequest,
    extractRoutesFromTrace,
    setCompareTraces,
    setTab,
    createNote,
    updateNote,
    deleteNote,
    askAiOnNote,
    sendNoteToAi,
    pushToast,
  } = useLensStore()

  const endpoint = endpoints.find((e) => e.id === selectedEndpointId) ?? null
  const epTraces = useMemo(
    () => traces.filter((t) => t.endpointId === selectedEndpointId),
    [traces, selectedEndpointId]
  )
  const epNotes = useMemo(
    () => allNotes.filter((n) => n.endpointId === selectedEndpointId),
    [allNotes, selectedEndpointId]
  )

  const [tab, setDrawerTab] = useState<DrawerTab>('overview')
  const [contextNotes, setContextNotes] = useState('')
  const [method, setMethod] = useState<HttpMethod>('GET')
  const [url, setUrl] = useState('')
  const [profile, setProfile] = useState('anon')
  const [headersText, setHeadersText] = useState('{\n  "Accept": "application/json"\n}')
  const [bodyText, setBodyText] = useState('')
  const [intent, setIntent] = useState('')
  const [sending, setSending] = useState(false)
  const [activeTrace, setActiveTrace] = useState<TraceRecord | null>(null)
  const [hydratedTrace, setHydratedTrace] = useState<TraceRecord | null>(null)
  const [codeFilter, setCodeFilter] = useState('')
  const [showRespRawReq, setShowRespRawReq] = useState(true)
  const [respViewMode, setRespViewMode] = useState<'raw' | 'body'>('raw')
  const [showRepeaterRaw, setShowRepeaterRaw] = useState(false)

  // Sticky Note composer
  const [noteTitle, setNoteTitle] = useState('')
  const [noteContent, setNoteContent] = useState('')
  const [noteColor, setNoteColor] = useState<NoteColor>('yellow')
  const [noteTags, setNoteTags] = useState('')
  const [askTarget, setAskTarget] = useState<'btw' | 'agy' | 'opencode' | 'terminal'>('btw')
  const [epCategory, setEpCategory] = useState('')
  const [epPriority, setEpPriority] = useState<'critical' | 'high' | 'medium' | 'low' | 'noise'>('medium')
  const [epVulnStatus, setEpVulnStatus] = useState<'none' | 'suspected' | 'confirmed'>('none')
  const [epVulnType, setEpVulnType] = useState('')
  const [expandedNoteId, setExpandedNoteId] = useState<string | null>(null)
  const [followUpText, setFollowUpText] = useState('')
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editContent, setEditContent] = useState('')

  useEffect(() => {
    if (!endpoint) return
    setContextNotes(endpoint.notes)
    setEpCategory(endpoint.category || '')
    setEpPriority(endpoint.priority || 'medium')
    setEpVulnStatus(endpoint.vulnStatus || 'none')
    setEpVulnType(endpoint.vulnType || '')
    setMethod(endpoint.method)
    setUrl(endpoint.sampleUrl)
    setIntent(`Manual replay ${endpoint.method} ${endpoint.normalizedPath}`)
    const matchedTrace = selectedTraceId ? epTraces.find((t) => t.id === selectedTraceId) : undefined
    setActiveTrace(matchedTrace ?? epTraces[0] ?? null)
    setHydratedTrace(null)
    setDrawerTab(activeTab === 'flow' ? 'response' : 'overview')
    setShowRespRawReq(activeTab === 'flow')
    setRespViewMode(activeTab === 'flow' ? 'raw' : 'body')
    setEditingNoteId(null)
  }, [endpoint?.id, selectedTraceId])

  const baseTrace = activeTrace ?? epTraces[0] ?? null

  // Hydrate full request/response headers & body from SQLite when summary trace is sparse
  useEffect(() => {
    if (!baseTrace) {
      setHydratedTrace(null)
      return
    }
    const needsHydrate =
      (!baseTrace.responseBody && baseTrace.sizeBytes > 0) ||
      Object.keys(baseTrace.requestHeaders || {}).length === 0 ||
      Object.keys(baseTrace.responseHeaders || {}).length === 0
    if (!needsHydrate) {
      setHydratedTrace(baseTrace)
      return
    }
    let cancelled = false
    fetch(`/api/traces/${encodeURIComponent(baseTrace.id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((full) => {
        if (!cancelled && full && full.id === baseTrace.id) {
          setHydratedTrace(full as TraceRecord)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [baseTrace?.id])

  if (!endpoint) return null

  const inspectedTrace = (hydratedTrace && baseTrace && hydratedTrace.id === baseTrace.id) ? hydratedTrace : baseTrace
  const bodyView = inspectedTrace ? formatBody(inspectedTrace.responseBody, inspectedTrace.contentType) : null
  const rawReqText = inspectedTrace
    ? buildRawHttpRequest({
        method: inspectedTrace.method,
        url: inspectedTrace.url,
        headers: inspectedTrace.requestHeaders || {},
        body: inspectedTrace.requestBody,
        profileHint: inspectedTrace.profileName,
      })
    : ''
  const rawRespText = inspectedTrace ? buildRawHttpResponse(inspectedTrace, bodyView?.formatted || '') : ''

  let repeaterParsedHeaders: Record<string, string> = {}
  try {
    if (headersText.trim()) repeaterParsedHeaders = JSON.parse(headersText) as Record<string, string>
  } catch {}
  const repeaterRawReq = buildRawHttpRequest({
    method,
    url,
    headers: repeaterParsedHeaders,
    body: bodyText || undefined,
    profileHint: profile,
  })
  const repeaterCurl = buildCurlCommand({
    method,
    url,
    headers: repeaterParsedHeaders,
    body: bodyText || undefined,
  })
  const jwtPreview = inspectedTrace
    ? decodeJwtPreview(Object.values(inspectedTrace.requestHeaders).join(' ') + ' ' + inspectedTrace.responseBody)
    : null

  const filteredCode =
    bodyView && codeFilter.trim()
      ? bodyView.formatted
          .split('\n')
          .filter((line) => line.toLowerCase().includes(codeFilter.trim().toLowerCase()))
          .join('\n')
      : bodyView?.formatted ?? ''

  const handleSend = async () => {
    setSending(true)
    try {
      let headers: Record<string, string> = {}
      if (headersText.trim()) {
        headers = JSON.parse(headersText) as Record<string, string>
      }
      const res = await sendManualRequest({
        method,
        url,
        profile,
        headers,
        body: bodyText || undefined,
        intent: intent || `Manual ${method} ${url}`,
        parentTraceId: inspectedTrace?.id,
      })
      setActiveTrace(res)
      setDrawerTab('response')
    } catch (err) {
      pushToast(`Replay lỗi: ${err instanceof Error ? err.message : String(err)}`, 'warn')
    } finally {
      setSending(false)
    }
  }

  const handleCreateNote = async (alsoAskAi = false) => {
    if (!noteTitle.trim() && !noteContent.trim()) {
      pushToast('Hãy nhập tiêu đề hoặc nội dung note trước khi ghim!', 'warn')
      return
    }
    const questionText = noteContent.trim() || noteTitle.trim()
    const created = await createNote({
      endpointId: endpoint.id,
      traceId: inspectedTrace?.id ?? null,
      title: noteTitle.trim() || endpoint.normalizedPath,
      content: noteContent.trim(),
      color: noteColor,
      tags: noteTags.split(',').map((s) => s.trim()).filter(Boolean),
      authorKind: 'human',
      authorName: 'You',
    })
    if (created) {
      setNoteTitle('')
      setNoteContent('')
      setNoteTags('')
      if (alsoAskAi) {
        setExpandedNoteId(created.id)
        await askAiOnNote(created.id, questionText, askTarget)
      } else {
        pushToast('Đã ghim Sticky Note! Xem trên Brainstorm Board.', 'success')
      }
    }
  }

  const handleFollowUp = async (noteId: string) => {
    const q = followUpText.trim()
    if (!q) return
    setFollowUpText('')
    setExpandedNoteId(noteId)
    await askAiOnNote(noteId, q, askTarget)
  }

  const startEditNote = (n: ApiNote) => {
    setEditingNoteId(n.id)
    setEditTitle(n.title)
    setEditContent(n.content)
  }

  const saveEditNote = async (id: string) => {
    await updateNote(id, { title: editTitle, content: editContent })
    setEditingNoteId(null)
    pushToast('Đã cập nhật note!', 'success')
  }

  return (
    <aside className="flex h-full w-[480px] shrink-0 flex-col border-l-2 border-[#1e293b] bg-[#fffdf8] shadow-[-4px_0_0_rgba(30,41,59,0.08)]">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b-2 border-[#1e293b] bg-[#fef9c3] px-4 py-3 text-[#0c0e13]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="rounded-lg border-2 border-[#0c0e13] bg-[#bae6fd] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0c0e13]">
              {endpoint.method}
            </span>
            <span className="truncate text-xs font-bold text-[#334155]">{endpoint.serviceName}</span>
            <span className="sketch-pill bg-white/90 px-1.5 py-0.5 text-[9.5px] font-bold text-[#0c0e13]">
              {endpoint.source}
            </span>
          </div>
          <div className="mt-1 break-all font-mono text-xs font-bold text-[#0c0e13]">
            {endpoint.normalizedPath}
          </div>
        </div>
        <button
          onClick={() => selectEndpoint(null)}
          className="sketch-btn bg-[#fffdf8] p-1 text-[#1e293b]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Quick Actions */}
      <div className="flex items-center gap-2 border-b border-dashed border-[#cbd5e1] px-4 py-2">
        <button
          onClick={() =>
            void updateEndpoint(endpoint.id, {
              pinState: endpoint.pinState === 'focus' ? 'normal' : 'focus',
            })
          }
          className={`sketch-btn font-display flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold ${
            endpoint.pinState === 'focus' ? 'bg-[#fde68a] text-[#78350f]' : 'bg-[#fffdf8] text-[#1e293b]'
          }`}
        >
          <Target className="h-3 w-3" />
          {endpoint.pinState === 'focus' ? 'Đang ưu tiên' : 'Pin Focus'}
        </button>
        <button
          onClick={() =>
            void updateEndpoint(endpoint.id, {
              pinState: endpoint.pinState === 'out_of_scope' ? 'normal' : 'out_of_scope',
            })
          }
          className={`sketch-btn font-display flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold ${
            endpoint.pinState === 'out_of_scope' ? 'bg-[#fecdd3] text-[#9f1239]' : 'bg-[#fffdf8] text-[#1e293b]'
          }`}
        >
          <EyeOff className="h-3 w-3" />
          {endpoint.pinState === 'out_of_scope' ? 'Out of Scope' : 'Mute / OOS'}
        </button>
        <button
          onClick={() => {
            void navigator.clipboard.writeText(endpoint.sampleUrl)
            pushToast('Đã copy URL mẫu!', 'success')
          }}
          className="sketch-btn font-display ml-auto flex items-center gap-1 bg-[#fffdf8] px-2.5 py-1 text-[11px] font-semibold text-[#1e293b]"
        >
          <Copy className="h-3 w-3" />
          URL
        </button>
      </div>

      {/* Sub-tabs */}
      <div className="flex overflow-x-auto border-b-2 border-[#1e293b] bg-[#f5efe2] px-2 pt-1.5">
        {(
          [
            ['overview', 'Overview'],
            ['notes', `Notes (${epNotes.length})`],
            ['repeater', 'Repeater'],
            ['response', 'Resp / JS'],
            ['traces', `Traces (${epTraces.length})`],
          ] as Array<[DrawerTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setDrawerTab(id)}
            className={`font-display shrink-0 rounded-t-xl border-x-2 border-t-2 px-2.5 py-1.5 text-[11.5px] font-bold transition ${
              tab === id
                ? '-mb-[2px] border-[#1e293b] bg-[#fffdf8] text-[#1e293b]'
                : 'border-transparent text-[#64748b] hover:text-[#1e293b]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 text-xs">
        {tab === 'overview' && (
          <div className="space-y-4">
            <div>
              <div className="font-display mb-1 text-[10.5px] font-bold uppercase tracking-wider text-[#64748b]">
                Phân loại &amp; Ưu tiên (Lọc nhiễu trên Canvas)
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={epCategory}
                  onChange={(e) => setEpCategory(e.target.value)}
                  placeholder="vd: Auth / IAM, Admin, Noise..."
                  className="sketch-input min-w-0 flex-1 px-2.5 py-1.5 text-xs"
                />
                <select
                  value={epPriority}
                  onChange={(e) => setEpPriority(e.target.value as any)}
                  className="sketch-input px-2 py-1.5 text-xs font-bold"
                >
                  <option value="critical">critical</option>
                  <option value="high">high</option>
                  <option value="medium">medium</option>
                  <option value="low">low</option>
                  <option value="noise">noise</option>
                </select>
                <button
                  onClick={() =>
                    void updateEndpoint(endpoint.id, { category: epCategory.trim(), priority: epPriority }).then(() =>
                      pushToast('Đã cập nhật phân loại API!', 'success')
                    )
                  }
                  className="sketch-btn font-display bg-[#facc15] px-2.5 py-1.5 text-[11px] font-bold text-[#0c0e13]"
                >
                  Lưu
                </button>
              </div>
            </div>

            <div>
              <div className="font-display mb-1 text-[10.5px] font-bold uppercase tracking-wider text-[#64748b]">
                Phân loại lỗ hổng bảo mật (Human / AI tự định nghĩa)
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={epVulnStatus}
                  onChange={(e) => setEpVulnStatus(e.target.value as 'none' | 'suspected' | 'confirmed')}
                  className="sketch-input px-2 py-1.5 text-xs font-bold"
                >
                  <option value="none">Bình thường</option>
                  <option value="suspected">Nghi ngờ</option>
                  <option value="confirmed">Xác nhận</option>
                </select>
                <input
                  value={epVulnType}
                  onChange={(e) => setEpVulnType(e.target.value)}
                  list="apilens-vuln-presets"
                  placeholder="Loại lỗ hổng (vd: IDOR / BOLA...)"
                  className="sketch-input min-w-0 flex-1 px-2.5 py-1.5 text-xs"
                />
                <datalist id="apilens-vuln-presets">
                  <option value="IDOR / BOLA" />
                  <option value="Broken Auth" />
                  <option value="Privilege Escalation" />
                  <option value="Info Leak" />
                  <option value="Mass Assignment" />
                  <option value="SSRF" />
                  <option value="CORS / Misconfig" />
                  <option value="Rate Limit" />
                  <option value="SQLi / Injection" />
                  <option value="Business Logic" />
                </datalist>
                <button
                  onClick={() =>
                    void updateEndpoint(endpoint.id, {
                      vulnStatus: epVulnStatus,
                      vulnType: epVulnStatus === 'none' ? '' : epVulnType.trim(),
                    }).then(() => pushToast('Đã cập nhật nhãn lỗ hổng!', 'success'))
                  }
                  className="sketch-btn font-display bg-[#fecdd3] px-2.5 py-1.5 text-[11px] font-bold text-[#0c0e13]"
                >
                  Gắn
                </button>
              </div>
            </div>

            <div>
              <div className="font-display mb-1 text-[10.5px] font-bold uppercase tracking-wider text-[#64748b]">
                Sample URL
              </div>
              <div className="sketch-input break-all px-2.5 py-2 font-mono text-[11px] font-semibold">
                {endpoint.sampleUrl}
              </div>
            </div>

            {(endpoint.summary || endpoint.description) && (
              <div className="sketch-card bg-[#f8fafc] p-3">
                {endpoint.summary && <div className="font-display font-bold text-[#1e293b]">{endpoint.summary}</div>}
                {endpoint.description && (
                  <div className="font-hand mt-1 whitespace-pre-wrap text-[14px] text-[#475569]">
                    {endpoint.description}
                  </div>
                )}
              </div>
            )}

            {/* Quick linked sticky notes preview */}
            <div className="sketch-card bg-[#fef9c3] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="font-display flex items-center gap-1.5 text-xs font-bold text-[#0c0e13]">
                  <StickyNote className="h-3.5 w-3.5" />
                  Sticky Notes gắn API ({epNotes.length})
                </div>
                <button
                  onClick={() => setDrawerTab('notes')}
                  className="sketch-btn font-display bg-[#fef08a] px-2 py-0.5 text-[10.5px] font-bold text-[#0c0e13]"
                >
                  + Take Note
                </button>
              </div>
              {epNotes.length === 0 ? (
                <p className="font-hand mt-1.5 text-[14px] text-[#334155]">
                  Chưa có sticky note nào. Cả bạn và AI đều có thể ghi chú & đưa lên Brainstorm Board!
                </p>
              ) : (
                <div className="mt-2 space-y-1.5">
                  {epNotes.slice(0, 3).map((n) => (
                    <div
                      key={n.id}
                      className="rounded-lg border border-[#1e293b] px-2.5 py-1.5"
                      style={{ background: NOTE_COLOR_META[n.color]?.bg ?? '#fffdf8' }}
                    >
                      <div className="flex items-center justify-between text-[10.5px] font-bold">
                        <span className="truncate">{n.title || 'Untitled'}</span>
                        <span className="text-[9.5px] text-[#475569]">
                          {n.authorKind === 'ai' ? `AI·${n.authorName}` : 'You'}
                        </span>
                      </div>
                      <div className="font-hand truncate text-[13px] text-[#334155]">{n.content}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="font-display mb-1.5 text-[10.5px] font-bold uppercase tracking-wider text-[#64748b]">
                Role × Status Matrix
              </div>
              {Object.keys(endpoint.authMatrix).length === 0 ? (
                <div className="rounded-xl border-2 border-dashed border-[#cbd5e1] p-3 text-[#64748b]">
                  Chưa có request nào. Mở tab <b>Repeater</b> hoặc để AI gọi endpoint này.
                </div>
              ) : (
                <div className="sketch-card overflow-hidden bg-[#fffdf8]">
                  <table className="w-full text-left text-[11px]">
                    <thead className="border-b-2 border-[#1e293b] bg-[#f5efe2] text-[#475569]">
                      <tr>
                        <th className="px-2.5 py-1.5">Profile</th>
                        <th className="px-2.5 py-1.5">Status</th>
                        <th className="px-2.5 py-1.5">Size</th>
                        <th className="px-2.5 py-1.5">Hash</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#e2e8f0]">
                      {Object.values(endpoint.authMatrix).map((cell) => (
                        <tr key={cell.profile}>
                          <td className="px-2.5 py-1.5 font-mono font-bold text-[#1e293b]">{cell.profile}</td>
                          <td className="px-2.5 py-1.5 font-mono font-bold text-[#0284c7]">{cell.status}</td>
                          <td className="px-2.5 py-1.5 font-mono text-[#475569]">{cell.sizeBytes}B</td>
                          <td className="px-2.5 py-1.5 font-mono text-[#94a3b8]">{cell.bodyHash}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div>
              <div className="font-display mb-1 text-[10.5px] font-bold uppercase tracking-wider text-[#64748b]">
                Quick Context cho AI
              </div>
              <textarea
                value={contextNotes}
                onChange={(e) => setContextNotes(e.target.value)}
                rows={3}
                placeholder="Ghi ngắn context kỹ thuật để AI đọc nhanh..."
                className="sketch-input font-hand w-full p-2.5 text-[15px]"
              />
              <button
                onClick={() => void updateEndpoint(endpoint.id, { notes: contextNotes }).then(() => pushToast('Đã lưu context!', 'success'))}
                className="sketch-btn font-display mt-1.5 bg-[#bae6fd] px-3 py-1 text-[11px] font-bold text-[#0c4a6e]"
              >
                Lưu Context
              </button>
            </div>
          </div>
        )}

        {tab === 'notes' && (
          <div className="space-y-4">
            {/* Composer */}
            <div
              className="sketch-sticky relative p-3"
              style={{ background: NOTE_COLOR_META[noteColor].bg }}
            >
              <span className="washi-tape absolute -top-2 left-1/2 h-3.5 w-14 -translate-x-1/2 -rotate-1" />
              <div className="font-display mb-2 text-xs font-bold text-[#1e293b]">
                Ghim Sticky Note mới
              </div>
              <input
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Tiêu đề ngắn (vd: Nghi vấn check ownerId)"
                className="sketch-input font-display mb-2 w-full px-2.5 py-1.5 text-xs font-semibold"
              />
              <textarea
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                rows={3}
                placeholder="Nội dung ghi chú... (AI cũng đọc & nối được note này trên Brainstorm Board!)"
                className="sketch-input font-hand w-full p-2 text-[15px]"
              />
              <input
                value={noteTags}
                onChange={(e) => setNoteTags(e.target.value)}
                placeholder="Tags cách nhau bởi dấu phẩy (vd: auth, todo, idor)"
                className="sketch-input mt-2 w-full px-2.5 py-1 text-[11px]"
              />
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {NOTE_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setNoteColor(c)}
                      title={NOTE_COLOR_META[c].label}
                      className={`h-5 w-5 rounded-full border-2 border-[#1e293b] transition ${
                        noteColor === c ? 'scale-115 ring-2 ring-[#1e293b] ring-offset-1' : ''
                      }`}
                      style={{ background: NOTE_COLOR_META[c].swatch }}
                    />
                  ))}
                </div>
                <select
                  value={askTarget}
                  onChange={(e) => setAskTarget(e.target.value as 'btw' | 'agy' | 'opencode' | 'terminal')}
                  className="sketch-input px-1.5 py-1 text-[10.5px] font-bold"
                  title="Chọn AI để phản biện"
                >
                  <option value="btw">Session /btw</option>
                  <option value="agy">AGY</option>
                  <option value="opencode">OpenCode</option>
                  <option value="terminal">Terminal</option>
                </select>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <button
                  onClick={() => void handleCreateNote(false)}
                  className="sketch-btn font-display flex flex-1 items-center justify-center gap-1 bg-[#1e293b] px-3 py-1.5 text-[11px] font-bold text-[#fef08a]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Pin Sticky Note
                </button>
                <button
                  onClick={() => void handleCreateNote(true)}
                  className="sketch-btn font-display flex flex-1 items-center justify-center gap-1 bg-[#e9d5ff] px-3 py-1.5 text-[11px] font-bold text-[#581c87]"
                  title="Ghim note và gửi ngay cho AI trả lời ngắn gọn / phản biện"
                >
                  <MessageSquareText className="h-3.5 w-3.5" />
                  Pin &amp; Hỏi AI
                </button>
              </div>
            </div>

            {/* Jump to Brainstorm Board */}
            <button
              onClick={() => setTab('brainstorm')}
              className="sketch-btn font-display flex w-full items-center justify-center gap-1.5 bg-[#e9d5ff] py-2 text-xs font-bold text-[#581c87]"
            >
              Mở trên Brainstorm Board (Connecting the Dots)
              <ArrowRight className="h-3.5 w-3.5" />
            </button>

            {/* Attached notes list */}
            <div className="space-y-3">
              {epNotes.length === 0 ? (
                <div className="font-hand rounded-xl border-2 border-dashed border-[#cbd5e1] p-5 text-center text-[15px] text-[#64748b]">
                  Chưa có ghi chú nào cho API này.
                </div>
              ) : (
                epNotes.map((n) => (
                  <div
                    key={n.id}
                    className="sketch-sticky p-3"
                    style={{ background: NOTE_COLOR_META[n.color]?.bg ?? '#fef9c3' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`sketch-pill flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold ${
                          n.authorKind === 'ai' ? 'bg-[#e9d5ff] text-[#581c87]' : 'bg-[#fffdf8] text-[#1e293b]'
                        }`}
                      >
                        {n.authorKind === 'ai' ? <Bot className="h-3 w-3" /> : <User className="h-3 w-3" />}
                        {n.authorKind === 'ai' ? `AI · ${n.authorName}` : 'You'}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => void updateNote(n.id, { pinned: !n.pinned })}
                          className={`rounded p-1 hover:bg-black/10 ${n.pinned ? 'text-[#b45309]' : 'text-[#64748b]'}`}
                          title="Ghim ưu tiên"
                        >
                          <Pin className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => startEditNote(n)}
                          className="rounded p-1 text-[#475569] hover:bg-black/10"
                          title="Sửa note"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => void deleteNote(n.id)}
                          className="rounded p-1 text-[#e11d48] hover:bg-black/10"
                          title="Xóa note"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {editingNoteId === n.id ? (
                      <div className="mt-2 space-y-2">
                        <input
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          className="sketch-input font-display w-full px-2 py-1 text-xs font-bold"
                        />
                        <textarea
                          value={editContent}
                          onChange={(e) => setEditContent(e.target.value)}
                          rows={3}
                          className="sketch-input font-hand w-full p-2 text-[14.5px]"
                        />
                        <div className="flex justify-end gap-1.5">
                          <button
                            onClick={() => setEditingNoteId(null)}
                            className="sketch-btn bg-[#fffdf8] px-2.5 py-1 text-[10.5px] font-bold"
                          >
                            Hủy
                          </button>
                          <button
                            onClick={() => void saveEditNote(n.id)}
                            className="sketch-btn bg-[#bbf7d0] px-2.5 py-1 text-[10.5px] font-bold text-[#14532d]"
                          >
                            Lưu
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {n.title && <div className="font-display mt-1.5 text-xs font-bold text-[#1e293b]">{n.title}</div>}
                        <p className="font-hand mt-1 whitespace-pre-wrap text-[15px] leading-snug text-[#334155]">
                          {n.content}
                        </p>
                      </>
                    )}

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-1">
                        {n.tags.map((t) => (
                          <span
                            key={t}
                            className="rounded-md border border-[#1e293b]/40 bg-white/60 px-1.5 py-0.5 text-[9.5px] font-bold text-[#334155]"
                          >
                            #{t}
                          </span>
                        ))}
                      </div>
                      <div className="flex items-center gap-1">
                        {NOTE_COLORS.map((c) => (
                          <button
                            key={c}
                            onClick={() => void updateNote(n.id, { color: c })}
                            className={`h-3.5 w-3.5 rounded-full border border-[#1e293b] ${
                              n.color === c ? 'ring-1 ring-[#1e293b] ring-offset-1' : 'opacity-70 hover:opacity-100'
                            }`}
                            style={{ background: NOTE_COLOR_META[c].swatch }}
                          />
                        ))}
                      </div>
                    </div>

                    {/* Collapsible AI Q&A / Phản biện bar */}
                    <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-dashed border-[#1e293b]/25 pt-2">
                      <button
                        onClick={() => setExpandedNoteId(expandedNoteId === n.id ? null : n.id)}
                        className={`sketch-pill flex items-center gap-1 px-2.5 py-0.5 font-display text-[10.5px] font-bold transition ${
                          n.aiStatus === 'thinking'
                            ? 'bg-[#bae6fd] text-[#0c4a6e]'
                            : (n.replies?.length ?? 0) > 0
                            ? 'bg-[#e9d5ff] text-[#581c87]'
                            : 'bg-white/75 text-[#475569] hover:bg-white'
                        }`}
                      >
                        {n.aiStatus === 'thinking' ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <MessageSquareText className="h-3 w-3" />
                        )}
                        {n.aiStatus === 'thinking'
                          ? 'AI đang phản biện...'
                          : (n.replies?.length ?? 0) > 0
                          ? `Phản hồi AI (${(n.replies ?? []).filter((r) => r.role === 'answer').length}) ${expandedNoteId === n.id ? '▴' : '▾'}`
                          : 'Hỏi / Phản biện AI'}
                      </button>

                      {n.authorKind === 'human' && (
                        <button
                          onClick={() => void sendNoteToAi(n.id)}
                          className="sketch-pill flex items-center gap-1 bg-[#facc15] px-2 py-0.5 font-display text-[10px] font-bold text-[#0c0e13]"
                          title="Gửi toàn bộ nội dung note này cho AI xem xét"
                        >
                          <Send className="h-2.5 w-2.5" />
                          Send to AI
                        </button>
                      )}
                    </div>

                    {/* Expanded concise Q&A thread inside this note */}
                    {expandedNoteId === n.id && (
                      <div className="mt-2 space-y-2 rounded-xl border-2 border-[#1e293b] bg-[#fffdf8] p-2.5">
                        {(n.replies?.length ?? 0) > 0 ? (
                          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
                            {(n.replies ?? []).map((rep) => (
                              <div
                                key={rep.id}
                                className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                                  rep.role === 'question'
                                    ? 'border-[#0284c7]/40 bg-[#e0f2fe] text-[#0c4a6e]'
                                    : rep.status === 'error'
                                    ? 'border-[#e11d48]/40 bg-[#ffe4e6] text-[#9f1239]'
                                    : 'border-[#7c3aed]/35 bg-[#f3e8ff] text-[#3b0764]'
                                }`}
                              >
                                <div className="mb-0.5 flex items-center justify-between font-display text-[9.5px] font-bold uppercase opacity-75">
                                  <span>{rep.role === 'question' ? 'Bạn hỏi / phản biện' : `AI · ${rep.authorName}`}</span>
                                  {rep.status === 'pending' && <Loader2 className="h-3 w-3 animate-spin" />}
                                </div>
                                <div className="whitespace-pre-wrap leading-snug">{rep.content}</div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="font-hand text-[14px] text-[#64748b]">
                            Gửi câu hỏi ngắn hoặc ý phản biện — AI sẽ trả lời gọn và lưu ngay trong note này.
                          </div>
                        )}
                        <div className="flex items-center gap-1.5">
                          <input
                            value={followUpText}
                            onChange={(e) => setFollowUpText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault()
                                void handleFollowUp(n.id)
                              }
                            }}
                            placeholder={`Hỏi ${askTarget.toUpperCase()}... (vd: Có chắc 401 đã an toàn chưa?)`}
                            className="sketch-input min-w-0 flex-1 px-2 py-1 text-[11px]"
                          />
                          <button
                            onClick={() => void handleFollowUp(n.id)}
                            className="sketch-btn bg-[#e9d5ff] p-1.5 text-[#581c87]"
                            title="Gửi câu hỏi"
                          >
                            <Send className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'repeater' && (
          <div className="space-y-3">
            <div className="flex gap-2">
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as HttpMethod)}
                className="sketch-input px-2 py-1.5 font-mono text-xs font-bold text-[#0c4a6e]"
              >
                {['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="sketch-input flex-1 px-2.5 py-1.5 font-mono text-[11px]"
              />
            </div>

            <div className="flex gap-2">
              <label className="flex-1">
                <span className="font-display mb-1 block text-[10px] font-bold uppercase text-[#64748b]">Auth Profile</span>
                <select
                  value={profile}
                  onChange={(e) => setProfile(e.target.value)}
                  className="sketch-input w-full px-2 py-1.5 text-xs font-semibold"
                >
                  {profiles.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name} ({p.authScheme})
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex-[1.5]">
                <span className="font-display mb-1 block text-[10px] font-bold uppercase text-[#64748b]">Intent</span>
                <input
                  value={intent}
                  onChange={(e) => setIntent(e.target.value)}
                  className="sketch-input w-full px-2.5 py-1.5 text-xs"
                />
              </label>
            </div>

            <div>
              <span className="font-display mb-1 block text-[10px] font-bold uppercase text-[#64748b]">Headers (JSON)</span>
              <textarea
                value={headersText}
                onChange={(e) => setHeadersText(e.target.value)}
                rows={4}
                className="sketch-input w-full p-2 font-mono text-[11px]"
              />
            </div>

            {method !== 'GET' && method !== 'HEAD' && (
              <div>
                <span className="font-display mb-1 block text-[10px] font-bold uppercase text-[#64748b]">Request Body</span>
                <textarea
                  value={bodyText}
                  onChange={(e) => setBodyText(e.target.value)}
                  rows={5}
                  placeholder='{"key": "value"}'
                  className="sketch-input w-full p-2 font-mono text-[11px]"
                />
              </div>
            )}

            <button
              onClick={() => void handleSend()}
              disabled={sending}
              className="sketch-btn font-display flex w-full items-center justify-center gap-2 bg-[#7dd3fc] px-4 py-2 text-xs font-bold text-[#0c0e13] disabled:opacity-60"
            >
              {sending ? <Play className="h-3.5 w-3.5 animate-pulse" /> : <Send className="h-3.5 w-3.5" />}
              {sending ? 'Đang gửi...' : 'Send via API-Lens'}
            </button>

            {/* Collapsible Burp-style Raw HTTP Request dropdown + Copy curl */}
            <div className="sketch-card overflow-hidden bg-[#f5efe2]">
              <button
                type="button"
                onClick={() => setShowRepeaterRaw((v) => !v)}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-bold text-[#1e293b] hover:bg-black/5"
              >
                <span className="font-display flex items-center gap-1.5">
                  {showRepeaterRaw ? <ChevronDown className="h-4 w-4 text-[#facc15]" /> : <ChevronRight className="h-4 w-4 text-[#facc15]" />}
                  Raw HTTP Request (Burp)
                </span>
                <span
                  className="flex items-center gap-1"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(repeaterRawReq)
                      pushToast('Đã copy Raw HTTP Request!', 'success')
                    }}
                    className="sketch-pill bg-[#fef08a] px-2 py-0.5 font-mono text-[10px] font-bold text-[#0c0e13]"
                  >
                    Copy Raw
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(repeaterCurl)
                      pushToast('Đã copy lệnh curl!', 'success')
                    }}
                    className="sketch-pill bg-[#bae6fd] px-2 py-0.5 font-mono text-[10px] font-bold text-[#0c0e13]"
                  >
                    Copy curl
                  </button>
                </span>
              </button>
              {showRepeaterRaw && (
                <pre className="max-h-60 overflow-auto border-t-2 border-dashed border-[#cbd5e1] bg-[#0c0e13] p-3 font-mono text-[10.5px] leading-relaxed text-[#f8fafc]">
                  {repeaterRawReq}
                </pre>
              )}
            </div>
          </div>
        )}

        {tab === 'response' && (
          <div className="space-y-3">
            {!inspectedTrace ? (
              <div className="rounded-xl border-2 border-dashed border-[#cbd5e1] p-4 text-[#64748b]">
                Chưa có trace nào được ghi.
              </div>
            ) : (
              <>
                <div className="sketch-card flex flex-wrap items-center gap-1.5 bg-[#f8fafc] px-3 py-2 font-mono text-[11px]">
                  <span className="font-bold text-[#4ade80]">{inspectedTrace.statusCode || inspectedTrace.state}</span>
                  <span className="text-[#475569]">{inspectedTrace.durationMs}ms</span>
                  <span className="text-[#475569]">{inspectedTrace.sizeBytes}B</span>
                  <span className="rounded border border-[#1e293b] bg-[#fef9c3] px-1.5 py-0.5 font-bold text-[#0c0e13]">
                    {inspectedTrace.profileName}
                  </span>
                  <button
                    onClick={() => {
                      void navigator.clipboard.writeText(
                        buildCurlCommand({
                          method: inspectedTrace.method,
                          url: inspectedTrace.url,
                          headers: inspectedTrace.requestHeaders || {},
                          body: inspectedTrace.requestBody,
                        })
                      )
                      pushToast('Đã copy lệnh curl!', 'success')
                    }}
                    className="sketch-pill ml-auto flex items-center gap-1 bg-[#bae6fd] px-2 py-0.5 text-[10px] font-bold text-[#0c0e13]"
                  >
                    <Copy className="h-2.5 w-2.5" /> curl
                  </button>
                  <button
                    onClick={() => {
                      void navigator.clipboard.writeText(rawReqText)
                      pushToast('Đã copy Raw Request!', 'success')
                    }}
                    className="sketch-pill bg-[#fef08a] px-2 py-0.5 text-[10px] font-bold text-[#0c0e13]"
                  >
                    Raw Req
                  </button>
                </div>

                {/* Collapsible Burp-style Raw HTTP Request */}
                <div className="sketch-card overflow-hidden bg-[#f5efe2]">
                  <button
                    type="button"
                    onClick={() => setShowRespRawReq((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left font-display text-[11px] font-bold text-[#1e293b] hover:bg-black/5"
                  >
                    <span className="flex items-center gap-1.5">
                      {showRespRawReq ? <ChevronDown className="h-3.5 w-3.5 text-[#facc15]" /> : <ChevronRight className="h-3.5 w-3.5 text-[#facc15]" />}
                      Raw HTTP Request (Burp)
                    </span>
                    <span className="font-mono text-[9.5px] text-[#64748b]">{inspectedTrace.id}</span>
                  </button>
                  {showRespRawReq && (
                    <pre className="max-h-52 overflow-auto border-t-2 border-dashed border-[#cbd5e1] bg-[#0c0e13] p-3 font-mono text-[10.5px] leading-relaxed text-[#f8fafc]">
                      {rawReqText}
                    </pre>
                  )}
                </div>

                {inspectedTrace.extractedRoutes.length > 0 && (
                  <div className="sketch-card bg-[#e0f2fe] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-display flex items-center gap-1.5 text-xs font-bold text-[#0c4a6e]">
                        <Code2 className="h-4 w-4" />
                        Tìm thấy {inspectedTrace.extractedRoutes.length} route ẩn!
                      </div>
                      <button
                        onClick={() => void extractRoutesFromTrace(inspectedTrace.id)}
                        className="sketch-btn font-display flex items-center gap-1 bg-[#fef08a] px-2.5 py-1 text-[10px] font-bold text-[#1e293b]"
                      >
                        <Sparkles className="h-3 w-3" />
                        Đưa lên Map
                      </button>
                    </div>
                    <div className="mt-2 max-h-24 space-y-0.5 overflow-y-auto font-mono text-[10.5px] text-[#0c4a6e]">
                      {inspectedTrace.extractedRoutes.slice(0, 20).map((r) => (
                        <div key={r} className="truncate">{r}</div>
                      ))}
                    </div>
                  </div>
                )}

                {jwtPreview && (
                  <div className="sketch-card bg-[#fef9c3] p-2.5">
                    <div className="font-display mb-1 text-[10px] font-bold uppercase text-[#854d0e]">Decoded JWT Payload</div>
                    <pre className="max-h-28 overflow-auto font-mono text-[10px] text-[#1e293b]">
                      {JSON.stringify(jwtPreview, null, 2)}
                    </pre>
                  </div>
                )}

                {inspectedTrace.errorMessage && (
                  <div className="sketch-card bg-[#fecdd3] p-2.5 font-semibold text-[#9f1239]">
                    {inspectedTrace.errorMessage}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 rounded-lg border-2 border-[#1e293b] bg-[#f5efe2] p-0.5">
                    <button
                      onClick={() => setRespViewMode('raw')}
                      className={`rounded px-2 py-0.5 font-display text-[10.5px] font-bold ${
                        respViewMode === 'raw' ? 'bg-[#facc15] text-[#0c0e13]' : 'text-[#64748b]'
                      }`}
                    >
                      Raw Response
                    </button>
                    <button
                      onClick={() => setRespViewMode('body')}
                      className={`rounded px-2 py-0.5 font-display text-[10.5px] font-bold ${
                        respViewMode === 'body' ? 'bg-[#facc15] text-[#0c0e13]' : 'text-[#64748b]'
                      }`}
                    >
                      Body / JS
                    </button>
                  </div>
                  <button
                    onClick={() => {
                      void navigator.clipboard.writeText(rawRespText)
                      pushToast('Đã copy Raw Response!', 'success')
                    }}
                    className="sketch-pill bg-[#e2e8f0] px-2 py-0.5 font-mono text-[10px] font-bold text-[#0c0e13]"
                  >
                    Copy Resp
                  </button>
                </div>

                <input
                  value={codeFilter}
                  onChange={(e) => setCodeFilter(e.target.value)}
                  placeholder={bodyView?.isJs ? 'Tìm trong mã JS/HTML...' : 'Lọc dòng response...'}
                  className="sketch-input w-full px-2.5 py-1.5 font-mono text-[11px]"
                />

                <pre className="sketch-input max-h-[380px] overflow-auto bg-[#f8fafc] p-3 font-mono text-[11px] leading-relaxed text-[#1e293b]">
                  {respViewMode === 'raw'
                    ? (codeFilter.trim()
                        ? rawRespText
                            .split('\n')
                            .filter((line) => line.toLowerCase().includes(codeFilter.trim().toLowerCase()))
                            .join('\n')
                        : rawRespText)
                    : (filteredCode || '(empty body)')}
                </pre>
              </>
            )}
          </div>
        )}

        {tab === 'traces' && (
          <div className="space-y-2">
            {epTraces.length >= 2 && (
              <button
                onClick={() => {
                  setCompareTraces(epTraces[1].id, epTraces[0].id)
                  setTab('flow')
                }}
                className="sketch-btn font-display mb-2 w-full bg-[#bae6fd] py-1.5 text-[11px] font-bold text-[#0c4a6e]"
              >
                So sánh 2 Traces mới nhất
              </button>
            )}
            {epTraces.length === 0 ? (
              <div className="text-[#64748b]">Chưa có trace nào.</div>
            ) : (
              epTraces.map((tr) => (
                <button
                  key={tr.id}
                  onClick={() => {
                    setActiveTrace(tr)
                    setDrawerTab('response')
                  }}
                  className="sketch-card sketch-card-hover flex w-full items-center justify-between bg-[#fffdf8] px-3 py-2 text-left"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-mono text-[11px]">
                      <span className="font-bold text-[#047857]">{tr.statusCode || tr.state}</span>
                      <span className="font-bold text-[#0284c7]">{tr.agentId}</span>
                      <span className="rounded border border-[#1e293b] bg-[#fef9c3] px-1 text-[10px] font-bold text-[#1e293b]">
                        {tr.profileName}
                      </span>
                    </div>
                    <div className="font-hand mt-0.5 truncate text-[13.5px] text-[#475569]">{tr.intent || tr.url}</div>
                  </div>
                  <div className="ml-2 shrink-0 text-right font-mono text-[10px] text-[#64748b]">
                    <div>{tr.durationMs}ms</div>
                    <div>{tr.sizeBytes}B</div>
                  </div>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  )
}
