import { useMemo, useState, useEffect, useRef, useCallback } from 'react'
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  MarkerType,
  useReactFlow,
  type Node,
  type Edge,
  type NodeProps,
} from '@xyflow/react'
import dagre from '@dagrejs/dagre'
import {
  Activity,
  ArrowDownToLine,
  Columns2,
  Copy,
  EyeOff,
  GitBranch,
  GitCompare,
  ListFilter,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import type { ActivityEvent, DiffResult, TraceRecord } from '@apilens/shared'
import { useLensStore } from '../stores/useLensStore.js'

type HistoryMode = 'history' | 'split' | 'flow' | 'diff'

const STATUS_DOT: Record<ActivityEvent['status'], string> = {
  running: 'bg-[#38bdf8] animate-ping',
  ok: 'bg-[#4ade80]',
  warn: 'bg-[#fbbf24]',
  error: 'bg-[#fb7185]',
}

function statusPillBg(status: number): string {
  if (status >= 200 && status < 300) return 'bg-[#bbf7d0] text-[#0c0e13]'
  if (status === 401 || status === 403) return 'bg-[#fde68a] text-[#0c0e13]'
  if (status >= 400) return 'bg-[#fecdd3] text-[#0c0e13]'
  return 'bg-[#e2e8f0] text-[#0c0e13]'
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('vi-VN', { hour12: false })
  } catch {
    return ''
  }
}

interface TraceNodeData extends Record<string, unknown> {
  trace: TraceRecord
  stepNum: number
  color: string
  selected: boolean
}

function TraceCardNode({ data }: NodeProps<Node<TraceNodeData>>) {
  const { trace, stepNum, color, selected } = data
  return (
    <div
      className={`sketch-card sketch-card-hover w-[340px] cursor-pointer p-3 ${
        selected ? 'bg-[#e0f2fe] ring-2 ring-[#0284c7] ring-offset-2 ring-offset-[#fdfaf3]' : 'bg-[#fffdf8]'
      }`}
    >
      <Handle type="target" position={Position.Top} className="!h-2.5 !w-2.5 !border-2 !border-[#0c0e13]" style={{ background: color }} />
      <Handle type="source" position={Position.Bottom} className="!h-2.5 !w-2.5 !border-2 !border-[#0c0e13]" style={{ background: color }} />

      <div className="flex items-center justify-between gap-2 text-[10.5px]">
        <div className="flex items-center gap-1.5">
          <span className="rounded-full border border-[#0c0e13] bg-[#facc15] px-1.5 py-0 font-mono text-[9.5px] font-extrabold text-[#0c0e13]">
            #{stepNum}
          </span>
          <span className="h-2.5 w-2.5 rounded-full border border-[#0c0e13]" style={{ background: color }} />
          <span className="font-display font-bold text-[#1e293b]">{trace.agentId}</span>
        </div>
        <span className={`rounded-md border border-[#0c0e13] px-1.5 py-0.5 font-mono text-[10px] font-bold ${statusPillBg(trace.statusCode)}`}>
          {trace.statusCode || trace.state} · {trace.durationMs}ms
        </span>
      </div>
      <div className="mt-2 flex items-center gap-1.5 font-mono text-[11.5px] font-bold text-[#1e293b]">
        <span className="shrink-0 rounded border border-[#0c0e13]/40 bg-[#bae6fd] px-1.5 py-0 text-[10px] text-[#0c0e13]">{trace.method}</span>
        <span className="truncate" title={trace.normalizedPath}>{trace.normalizedPath}</span>
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-2 text-[10.5px] text-[#475569]">
        <span className="min-w-0 flex-1 truncate" title={trace.intent}>
          {trace.intent || trace.url}
        </span>
        <span className="shrink-0 rounded border border-[#0c0e13] bg-[#fef9c3] px-1.5 font-mono text-[9.5px] font-bold text-[#0c0e13]">
          {trace.profileName}
        </span>
      </div>
    </div>
  )
}

const nodeTypes = { traceCard: TraceCardNode }

function FlowDagInner() {
  const {
    theme,
    traces,
    agents,
    activities,
    clearActivities,
    selectedTraceId,
    selectTrace,
    selectEndpoint,
    compareTraceA,
    compareTraceB,
    setCompareTraces,
    agentFilter,
    setAgentFilter,
    extractRoutesFromTrace,
    setTab,
    pushToast,
  } = useLensStore()

  const { setViewport } = useReactFlow()
  const flowContainerRef = useRef<HTMLDivElement | null>(null)

  const [mode, setMode] = useState<HistoryMode>('split')
  const [search, setSearch] = useState('')
  const [methodFilter, setMethodFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [hideTunnel, setHideTunnel] = useState(true)
  const [followLatest, setFollowLatest] = useState(true)
  const [diff, setDiff] = useState<DiffResult | null>(null)
  const [showEvents, setShowEvents] = useState(true)
  const [reframeTick, setReframeTick] = useState(0)

  const filteredTraces = useMemo(() => {
    const q = search.trim().toLowerCase()
    return traces.filter((t) => {
      if (hideTunnel && t.profileName === 'tunnel') return false
      if (agentFilter !== 'all' && t.agentId !== agentFilter) return false
      if (methodFilter !== 'all' && t.method !== methodFilter) return false
      if (statusFilter === '2xx' && !(t.statusCode >= 200 && t.statusCode < 300)) return false
      if (statusFilter === '401_403' && t.statusCode !== 401 && t.statusCode !== 403) return false
      if (statusFilter === 'err' && !(t.statusCode >= 400 || t.state === 'error' || t.state === 'blocked')) return false
      if (
        q &&
        !t.normalizedPath.toLowerCase().includes(q) &&
        !t.url.toLowerCase().includes(q) &&
        !t.intent.toLowerCase().includes(q) &&
        !t.agentId.toLowerCase().includes(q) &&
        !t.profileName.toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })
  }, [traces, agentFilter, methodFilter, statusFilter, search])

  const flowOrderedTraces = useMemo(() => filteredTraces.slice().reverse().slice(-60), [filteredTraces])
  const latestTraceId = flowOrderedTraces.length > 0 ? flowOrderedTraces[flowOrderedTraces.length - 1].id : null
  const tunnelCount = useMemo(() => traces.filter((t) => t.profileName === 'tunnel').length, [traces])

  const agentColor = useMemo(() => {
    const map = new Map<string, string>()
    for (const a of agents) map.set(a.id, a.color)
    return map
  }, [agents])

  const { nodes, edges } = useMemo(() => {
    const g = new dagre.graphlib.Graph()
    g.setDefaultEdgeLabel(() => ({}))
    // Top-to-Bottom vertical flow with generous spacing for readable arrow labels
    g.setGraph({ rankdir: 'TB', ranksep: 88, nodesep: 48, marginx: 40, marginy: 36 })

    const ids = new Set(flowOrderedTraces.map((t) => t.id))
    for (const t of flowOrderedTraces) {
      g.setNode(t.id, { width: 340, height: 102 })
    }

    const fEdges: Edge[] = []
    for (let i = 0; i < flowOrderedTraces.length; i++) {
      const tr = flowOrderedTraces[i]
      const source =
        tr.parentTraceId && ids.has(tr.parentTraceId)
          ? tr.parentTraceId
          : i > 0
          ? flowOrderedTraces[i - 1].id
          : null
      if (source && source !== tr.id) {
        g.setEdge(source, tr.id)
        const isExplicit = Boolean(tr.parentTraceId && ids.has(tr.parentTraceId))
        const rawLabel =
          tr.derivedNote?.trim() ||
          tr.intent?.trim() ||
          `${tr.method} ${tr.normalizedPath} (${tr.statusCode || tr.state})`
        const shortLabel = rawLabel.length > 42 ? rawLabel.slice(0, 40) + '…' : rawLabel
        fEdges.push({
          id: `flow::${source}-->${tr.id}`,
          source,
          target: tr.id,
          label: shortLabel,
          type: 'smoothstep',
          animated: tr.state === 'running',
          style: {
            stroke: isExplicit ? '#facc15' : '#64748b',
            strokeWidth: isExplicit ? 2.6 : 1.9,
            strokeDasharray: isExplicit ? undefined : '5 4',
          },
          labelStyle: {
            fill: '#0c0e13',
            fontSize: 10.5,
            fontWeight: 700,
            fontFamily: 'Be Vietnam Pro, sans-serif',
          },
          labelBgStyle: {
            fill: isExplicit ? '#fef08a' : '#e0f2fe',
            fillOpacity: 1,
            stroke: '#0c0e13',
            strokeWidth: 1.4,
          },
          labelBgPadding: [8, 3],
          labelBgBorderRadius: 8,
          markerEnd: { type: MarkerType.ArrowClosed, color: isExplicit ? '#facc15' : '#64748b' },
        })
      }
    }

    if (flowOrderedTraces.length > 0) dagre.layout(g)

    const fNodes: Node[] = flowOrderedTraces.map((tr, idx) => {
      const pos = g.node(tr.id) ?? { x: 0, y: 0 }
      return {
        id: tr.id,
        type: 'traceCard',
        position: { x: pos.x - 170, y: pos.y - 51 },
        data: {
          trace: tr,
          stepNum: idx + 1,
          color: agentColor.get(tr.agentId) || '#7dd3fc',
          selected: selectedTraceId === tr.id,
        },
      }
    })

    return { nodes: fNodes, edges: fEdges }
  }, [flowOrderedTraces, agentColor, selectedTraceId])

  const focusLatestNode = useCallback(
    (duration = 280) => {
      if (nodes.length === 0) return
      const latest = nodes[nodes.length - 1]
      const panelW = flowContainerRef.current?.clientWidth || 640
      const panelH = flowContainerRef.current?.clientHeight || 520
      const zoom = 0.9
      setViewport(
        {
          x: Math.round(panelW / 2 - (latest.position.x + 170) * zoom),
          y: Math.round(panelH * 0.58 - (latest.position.y + 51) * zoom),
          zoom,
        },
        { duration }
      )
    },
    [nodes, setViewport]
  )

  useEffect(() => {
    if (mode !== 'flow' && mode !== 'split') return
    if (!followLatest || !latestTraceId) return
    const t = window.setTimeout(() => focusLatestNode(reframeTick > 0 ? 280 : 180), 60)
    return () => window.clearTimeout(t)
  }, [mode, followLatest, latestTraceId, reframeTick, focusLatestNode])

  useEffect(() => {
    if (!compareTraceA || !compareTraceB) {
      setDiff(null)
      return
    }
    fetch(`/api/traces/diff?a=${encodeURIComponent(compareTraceA)}&b=${encodeURIComponent(compareTraceB)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setDiff(d as DiffResult | null))
      .catch(() => setDiff(null))
  }, [compareTraceA, compareTraceB])

  const openTraceDrawer = (tr: TraceRecord) => {
    selectTrace(tr.id)
    selectEndpoint(tr.endpointId)
  }

  const copyCurl = (tr: TraceRecord) => {
    const hs = Object.entries(tr.requestHeaders)
      .map(([k, v]) => `-H "${k}: ${v}"`)
      .join(' ')
    const body = tr.requestBody ? ` -d '${tr.requestBody.replace(/'/g, "'\\''")}'` : ''
    void navigator.clipboard.writeText(`curl -X ${tr.method} "${tr.url}" ${hs}${body}`.trim())
    pushToast('Đã copy lệnh curl!', 'success')
  }

  return (
    <div className="sketch-paper flex h-full w-full flex-col gap-2.5 overflow-hidden p-3">
      {/* Top Filter & View Switcher Bar */}
      <div className="sketch-card flex shrink-0 flex-wrap items-center gap-2 bg-[#fffdf8] px-3 py-2">
        <div className="flex items-center gap-0.5 rounded-xl border-2 border-[#1e293b] bg-[#f5efe2] p-0.5">
          {(
            [
              ['history', 'HTTP History', ListFilter],
              ['split', 'Split 50/50', Columns2],
              ['flow', 'Sơ đồ Flow', GitBranch],
              ['diff', 'Compare Diff', GitCompare],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setMode(id)}
              className={`font-display flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                mode === id
                  ? 'border border-[#0c0e13] bg-[#facc15] text-[#0c0e13]'
                  : 'text-[#64748b] hover:text-[#1e293b]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
              {id === 'diff' && compareTraceA && compareTraceB && (
                <span className="ml-0.5 h-2 w-2 rounded-full bg-[#ef4444]" />
              )}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 rounded-xl border-2 border-[#1e293b] bg-[#f5efe2] px-2.5 py-1">
          <Search className="h-3.5 w-3.5 text-[#64748b]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Lọc path, intent, agent..."
            className="w-40 bg-transparent text-xs font-semibold text-[#1e293b] placeholder-[#94a3b8] outline-none"
          />
        </div>

        <select
          value={agentFilter}
          onChange={(e) => setAgentFilter(e.target.value)}
          className="sketch-input px-2 py-1 text-xs font-bold"
        >
          <option value="all">Tất cả Agents ({traces.length})</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>{a.name} ({a.requestCount})</option>
          ))}
        </select>

        <select
          value={methodFilter}
          onChange={(e) => setMethodFilter(e.target.value)}
          className="sketch-input px-2 py-1 font-mono text-xs font-bold"
        >
          <option value="all">All Methods</option>
          {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
            <option key={m} value={m}>{m}</option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="sketch-input px-2 py-1 text-xs font-bold"
        >
          <option value="all">All Status</option>
          <option value="2xx">2xx OK</option>
          <option value="401_403">401 / 403</option>
          <option value="err">Errors / Blocked</option>
        </select>

        {tunnelCount > 0 && (
          <button
            onClick={() => setHideTunnel((v) => !v)}
            className={`sketch-btn font-display flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold ${
              hideTunnel ? 'bg-[#f5efe2] text-[#475569]' : 'bg-[#fef9c3] text-[#0c0e13]'
            }`}
            title="Ẩn/hiện kết nối HTTPS tunnel nội bộ (opencode.ai, ...)"
          >
            <EyeOff className="h-3.5 w-3.5" />
            {hideTunnel ? `Ẩn Tunnel (${tunnelCount})` : `Hiện Tunnel (${tunnelCount})`}
          </button>
        )}

        {(mode === 'flow' || mode === 'split') && (
          <button
            onClick={() => {
              setFollowLatest(true)
              setReframeTick((t) => t + 1)
            }}
            className={`sketch-btn font-display flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold ${
              followLatest
                ? 'bg-[#bbf7d0] text-[#0c0e13]'
                : 'animate-pulse bg-[#facc15] text-[#0c0e13]'
            }`}
            title="Tự động bám theo node mới nhất. Kéo/cuộn chuột trên canvas sẽ tạm dừng auto-follow."
          >
            <ArrowDownToLine className="h-3.5 w-3.5" />
            {followLatest ? `Auto Mới nhất (#${nodes.length})` : `↩ Về mới nhất (#${nodes.length})`}
          </button>
        )}

        <button
          onClick={() => setShowEvents((v) => !v)}
          className={`sketch-btn font-display ml-auto flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold ${
            showEvents ? 'bg-[#bae6fd] text-[#0c0e13]' : 'bg-[#fffdf8] text-[#475569]'
          }`}
          title="Ẩn/hiện luồng Live AI Events đã gộp"
        >
          <Activity className="h-3.5 w-3.5" />
          Live Feed ({activities.length})
        </button>
      </div>

      {/* Main Content Area */}
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
        {mode === 'diff' ? (
          <div className="sketch-card flex min-h-0 flex-1 flex-col overflow-hidden bg-[#fffdf8]">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b-2 border-[#1e293b] bg-[#fef9c3] px-4 py-2 text-[#0c0e13]">
              <div className="font-display flex items-center gap-2 text-sm font-bold">
                <GitCompare className="h-4 w-4" />
                Compare JSON Diff (So sánh 2 HTTP Trace)
              </div>
              <button
                onClick={() => setMode('history')}
                className="sketch-btn flex items-center gap-1 bg-[#fffdf8] px-2.5 py-1 font-display text-[11px] font-bold text-[#1e293b]"
                title="Đóng bảng Compare Diff"
              >
                <X className="h-3.5 w-3.5" /> Đóng Diff
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <label className="space-y-1">
                  <span className="font-display text-[10.5px] font-bold uppercase text-[#64748b]">Trace A</span>
                  <select
                    value={compareTraceA ?? ''}
                    onChange={(e) => setCompareTraces(e.target.value || null, compareTraceB)}
                    className="sketch-input w-full px-2.5 py-2 font-mono text-[11px]"
                  >
                    <option value="">Chọn Trace A...</option>
                    {traces.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.id} · {t.method} {t.normalizedPath} ({t.profileName}:{t.statusCode})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-display text-[10.5px] font-bold uppercase text-[#64748b]">Trace B</span>
                  <select
                    value={compareTraceB ?? ''}
                    onChange={(e) => setCompareTraces(compareTraceA, e.target.value || null)}
                    className="sketch-input w-full px-2.5 py-2 font-mono text-[11px]"
                  >
                    <option value="">Chọn Trace B...</option>
                    {traces.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.id} · {t.method} {t.normalizedPath} ({t.profileName}:{t.statusCode})
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {diff ? (
                <div className="space-y-3">
                  <div className="sketch-card grid grid-cols-3 gap-3 bg-[#f5efe2] p-3 text-center font-mono">
                    <div>
                      <div className="text-[10.5px] text-[#64748b]">Status</div>
                      <div className="text-sm font-bold text-[#1e293b]">{diff.statusA} → {diff.statusB}</div>
                    </div>
                    <div>
                      <div className="text-[10.5px] text-[#64748b]">Size</div>
                      <div className="text-sm font-bold text-[#1e293b]">{diff.sizeA}B → {diff.sizeB}B</div>
                    </div>
                    <div>
                      <div className="text-[10.5px] text-[#64748b]">Similarity</div>
                      <div className="text-sm font-bold text-[#facc15]">{diff.similarity}%</div>
                    </div>
                  </div>

                  {diff.added.length > 0 && (
                    <div>
                      <div className="font-display mb-1 text-[10.5px] font-bold uppercase text-[#166534]">Added ({diff.added.length})</div>
                      <pre className="sketch-input max-h-56 overflow-auto bg-[#dcfce7] p-3 font-mono text-[11px] text-[#0c0e13]">
                        {diff.added.map((a) => `+ ${a.path}: ${JSON.stringify(a.value)}`).join('\n')}
                      </pre>
                    </div>
                  )}
                  {diff.removed.length > 0 && (
                    <div>
                      <div className="font-display mb-1 text-[10.5px] font-bold uppercase text-[#9f1239]">Removed ({diff.removed.length})</div>
                      <pre className="sketch-input max-h-56 overflow-auto bg-[#ffe4e6] p-3 font-mono text-[11px] text-[#0c0e13]">
                        {diff.removed.map((r) => `- ${r.path}: ${JSON.stringify(r.value)}`).join('\n')}
                      </pre>
                    </div>
                  )}
                  {diff.changed.length > 0 && (
                    <div>
                      <div className="font-display mb-1 text-[10.5px] font-bold uppercase text-[#854d0e]">Changed ({diff.changed.length})</div>
                      <pre className="sketch-input max-h-64 overflow-auto bg-[#fef9c3] p-3 font-mono text-[11px] text-[#0c0e13]">
                        {diff.changed.map((c) => `~ ${c.path}: ${JSON.stringify(c.from)} → ${JSON.stringify(c.to)}`).join('\n')}
                      </pre>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border-2 border-dashed border-[#cbd5e1] p-8 text-center text-[#64748b]">
                  Chọn 2 trace (hoặc bấm nút <b>A / B</b> ngay trong bảng HTTP History) để so sánh status, size, header và từng trường JSON.
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className={`flex min-h-0 flex-1 gap-2.5 overflow-hidden ${mode === 'split' ? 'flex-row' : 'flex-col'}`}>
            {/* HTTP History Table */}
            {mode !== 'flow' && (
              <div className={`sketch-card flex min-h-0 min-w-0 flex-col overflow-hidden bg-[#fffdf8] ${mode === 'split' ? 'w-1/2' : 'flex-1'}`}>
                <div className="flex-1 overflow-auto">
                  <table className="w-full border-collapse text-left text-[11.5px]">
                    <thead className="sticky top-0 z-10 border-b-2 border-[#1e293b] bg-[#fef9c3] font-display text-[10.5px] font-bold uppercase text-[#0c0e13]">
                      <tr>
                        <th className="sticky top-0 bg-[#fef9c3] px-2.5 py-2">Time</th>
                        <th className="sticky top-0 bg-[#fef9c3] px-2 py-2">Agent</th>
                        <th className="sticky top-0 bg-[#fef9c3] px-2 py-2">Method</th>
                        <th className="sticky top-0 bg-[#fef9c3] px-2.5 py-2">Path / Hành vi (Intent)</th>
                        <th className="sticky top-0 bg-[#fef9c3] px-2 py-2 text-center">Status</th>
                        <th className="sticky top-0 bg-[#fef9c3] px-2 py-2">Profile</th>
                        <th className="sticky top-0 bg-[#fef9c3] px-2 py-2 text-right">Time/Size</th>
                        <th className="sticky top-0 bg-[#fef9c3] px-2 py-2 text-center">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-dashed divide-[#cbd5e1]">
                      {filteredTraces.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-10 text-center text-xs text-[#64748b]">
                            Chưa có HTTP request nào. Gửi từ Repeater, Proxy :8888, hoặc để OpenCode/AGY gọi `send_request`.
                          </td>
                        </tr>
                      ) : (
                        filteredTraces.map((tr) => {
                          const active = selectedTraceId === tr.id
                          return (
                            <tr
                              key={tr.id}
                              onClick={() => openTraceDrawer(tr)}
                              className={`cursor-pointer transition ${
                                active ? 'bg-[#e0f2fe] text-[#0c0e13]' : 'hover:bg-[#f5efe2]'
                              }`}
                              title="Nhấn để mở cửa sổ chi tiết API (Overview / Notes / Repeater / Resp / JS / Traces)"
                            >
                              <td className="px-2.5 py-1.5 font-mono text-[10px] text-[#64748b]">
                                {formatTime(tr.createdAt)}
                              </td>
                              <td className="px-2 py-1.5">
                                <span className="rounded border border-[#0c0e13]/40 bg-[#e9d5ff] px-1.5 py-0 font-mono text-[10px] font-bold text-[#0c0e13]">
                                  {tr.agentId}
                                </span>
                              </td>
                              <td className="px-2 py-1.5">
                                <span className="rounded border border-[#0c0e13]/40 bg-[#bae6fd] px-1.5 py-0 font-mono text-[10px] font-bold text-[#0c0e13]">
                                  {tr.method}
                                </span>
                              </td>
                              <td className="max-w-[280px] px-2.5 py-1.5">
                                <div className="truncate font-mono text-[11px] font-bold text-[#1e293b]">
                                  {tr.normalizedPath}
                                </div>
                                {tr.intent && (
                                  <div className="truncate text-[10.5px] text-[#64748b]">{tr.intent}</div>
                                )}
                              </td>
                              <td className="px-2 py-1.5 text-center">
                                <span className={`rounded border border-[#0c0e13] px-1.5 py-0.5 font-mono text-[10px] font-bold ${statusPillBg(tr.statusCode)}`}>
                                  {tr.statusCode || tr.state}
                                </span>
                              </td>
                              <td className="px-2 py-1.5 font-mono text-[10.5px] font-bold text-[#475569]">
                                {tr.profileName}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono text-[10px] text-[#64748b]">
                                {tr.durationMs}ms · {tr.sizeBytes}B
                              </td>
                              <td className="px-2 py-1.5 text-center" onClick={(e) => e.stopPropagation()}>
                                <div className="flex items-center justify-center gap-1">
                                  <button
                                    onClick={() => {
                                      setCompareTraces(tr.id, compareTraceB)
                                      if (compareTraceB) setMode('diff')
                                      else pushToast('Đã chọn Trace A — chọn thêm Trace B để Diff!', 'info')
                                    }}
                                    className={`rounded border border-[#0c0e13]/50 px-1 py-0 font-mono text-[9.5px] font-bold ${
                                      compareTraceA === tr.id ? 'bg-[#facc15] text-[#0c0e13]' : 'bg-[#f5efe2] text-[#475569]'
                                    }`}
                                    title="Đặt làm Trace A để Compare Diff"
                                  >
                                    A
                                  </button>
                                  <button
                                    onClick={() => {
                                      setCompareTraces(compareTraceA, tr.id)
                                      if (compareTraceA) setMode('diff')
                                      else pushToast('Đã chọn Trace B — chọn thêm Trace A để Diff!', 'info')
                                    }}
                                    className={`rounded border border-[#0c0e13]/50 px-1 py-0 font-mono text-[9.5px] font-bold ${
                                      compareTraceB === tr.id ? 'bg-[#facc15] text-[#0c0e13]' : 'bg-[#f5efe2] text-[#475569]'
                                    }`}
                                    title="Đặt làm Trace B để Compare Diff"
                                  >
                                    B
                                  </button>
                                  <button
                                    onClick={() => copyCurl(tr)}
                                    className="rounded p-0.5 text-[#64748b] hover:bg-white/10 hover:text-[#1e293b]"
                                    title="Copy curl"
                                  >
                                    <Copy className="h-3 w-3" />
                                  </button>
                                  {tr.extractedRoutes.length > 0 && (
                                    <button
                                      onClick={() => void extractRoutesFromTrace(tr.id)}
                                      className="rounded bg-[#fef08a] p-0.5 text-[#0c0e13]"
                                      title={`Thêm ${tr.extractedRoutes.length} route JS`}
                                    >
                                      <Sparkles className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Vertical Top-to-Bottom Flow Diagram */}
            {mode !== 'history' && (
              <div
                ref={flowContainerRef}
                className={`sketch-card relative min-h-0 min-w-0 overflow-hidden bg-[#fdfaf3] ${mode === 'split' ? 'w-1/2' : 'flex-1'}`}
              >
                {flowOrderedTraces.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-xs text-[#64748b]">
                    Chưa có trace để vẽ sơ đồ luồng dọc.
                  </div>
                ) : (
                  <ReactFlow
                    nodes={nodes}
                    edges={edges}
                    nodeTypes={nodeTypes}
                    onNodeClick={(_ev, node) => {
                      const found = traces.find((t) => t.id === node.id)
                      if (found) openTraceDrawer(found)
                    }}
                    onMoveStart={(ev) => {
                      if (ev) setFollowLatest(false)
                    }}
                    defaultViewport={{ x: 60, y: 36, zoom: 0.9 }}
                    minZoom={0.25}
                    maxZoom={2}
                  >
                    <Background
                      variant={BackgroundVariant.Dots}
                      gap={22}
                      size={1.4}
                      color={theme === 'dark' ? '#262b38' : '#d5cbb8'}
                    />
                    <Controls />
                  </ReactFlow>
                )}
                {flowOrderedTraces.length > 0 && !followLatest && (
                  <button
                    onClick={() => {
                      setFollowLatest(true)
                      setReframeTick((t) => t + 1)
                    }}
                    className="sketch-btn font-display absolute bottom-3 right-3 z-10 flex items-center gap-1.5 bg-[#facc15] px-3 py-1.5 text-[11.5px] font-bold text-[#0c0e13]"
                    title="Nhảy về request mới nhất và bật lại tự bám flow"
                  >
                    <ArrowDownToLine className="h-3.5 w-3.5" />
                    Nhảy về mới nhất (#{nodes.length})
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Merged Live AI Events Stream */}
        {showEvents && (
          <div className="sketch-card flex h-[140px] shrink-0 flex-col overflow-hidden bg-[#fffdf8]">
            <div className="flex shrink-0 items-center justify-between border-b-2 border-[#1e293b] bg-[#bae6fd] px-3 py-1.5 text-[#0c0e13]">
              <span className="font-display flex items-center gap-1.5 text-[11px] font-bold">
                <Activity className="h-3.5 w-3.5" />
                Live AI Event Stream ({activities.length})
              </span>
              <button
                onClick={clearActivities}
                className="rounded p-0.5 text-[#0c0e13] hover:bg-black/10"
                title="Xóa log sự kiện"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex-1 space-y-1 overflow-y-auto p-2 text-[11px]">
              {activities.length === 0 ? (
                <div className="py-4 text-center text-[#64748b]">Chưa có sự kiện Live AI nào.</div>
              ) : (
                activities.map((ev) => (
                  <div
                    key={ev.id}
                    onClick={() => {
                      if (ev.traceId) {
                        const tr = traces.find((t) => t.id === ev.traceId)
                        if (tr) openTraceDrawer(tr)
                      } else if (ev.endpointId) {
                        selectEndpoint(ev.endpointId)
                        setTab('canvas')
                      }
                    }}
                    className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#334155]/30 bg-[#f5efe2] px-2.5 py-1 hover:border-[#facc15]"
                  >
                    <span className={`h-2 w-2 shrink-0 rounded-full border border-[#0c0e13] ${STATUS_DOT[ev.status]}`} />
                    <span className="shrink-0 rounded border border-[#0c0e13]/40 bg-[#e9d5ff] px-1.5 py-0 font-mono text-[9.5px] font-bold text-[#0c0e13]">
                      {ev.agentId}
                    </span>
                    <span className="truncate font-mono text-[10.5px] font-bold text-[#1e293b]">{ev.title}</span>
                    {ev.detail && <span className="hidden truncate text-[10.5px] text-[#64748b] md:inline">· {ev.detail}</span>}
                    <span className="ml-auto shrink-0 font-mono text-[9.5px] text-[#64748b]">{formatTime(ev.timestamp)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export function FlowDagView() {
  return (
    <ReactFlowProvider>
      <FlowDagInner />
    </ReactFlowProvider>
  )
}
