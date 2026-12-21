import { useMemo, useCallback, useEffect, useState, useRef } from 'react'
import {
  ReactFlow,
  ReactFlowProvider,
  BaseEdge,
  EdgeLabelRenderer,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Handle,
  Position,
  MarkerType,
  getBezierPath,
  useNodesState,
  useReactFlow,
  type Node,
  type Edge,
  type EdgeProps,
  type NodeProps,
} from '@xyflow/react'
import {
  Bot,
  Compass,
  EyeOff,
  FileSpreadsheet,
  Filter,
  Layers,
  LayoutGrid,
  Play,
  PlugZap,
  Route,
  Search,
  ShieldAlert,
  Sparkles,
  StickyNote,
  Target,
  Wand2,
} from 'lucide-react'
import { useLensStore, type ActiveBeam } from '../stores/useLensStore.js'
import type { AgentNode, EndpointNode } from '@apilens/shared'

const METHOD_BADGE: Record<string, string> = {
  GET: 'bg-[#bae6fd] text-[#0c4a6e]',
  POST: 'bg-[#bbf7d0] text-[#14532d]',
  PUT: 'bg-[#fde68a] text-[#78350f]',
  PATCH: 'bg-[#e9d5ff] text-[#581c87]',
  DELETE: 'bg-[#fecdd3] text-[#9f1239]',
  HEAD: 'bg-[#e2e8f0] text-[#334155]',
  OPTIONS: 'bg-[#e2e8f0] text-[#334155]',
}

function statusPillClass(status: number): string {
  if (status >= 200 && status < 300) return 'bg-[#bbf7d0] text-[#14532d]'
  if (status === 401 || status === 403) return 'bg-[#fde68a] text-[#78350f]'
  if (status >= 400) return 'bg-[#fecdd3] text-[#9f1239]'
  return 'bg-[#e2e8f0] text-[#334155]'
}

interface AgentNodeData extends Record<string, unknown> {
  agent: AgentNode
  isLive: boolean
}

function AgentBeaconNode({ data }: NodeProps<Node<AgentNodeData>>) {
  const { agent, isLive } = data
  const active = isLive || agent.status === 'active' || agent.status === 'waiting_approval'
  return (
    <div
      className={`sketch-card w-[236px] bg-[#fffdf8] p-3 ${active ? 'apilens-agent-active ring-2 ring-[#0284c7]/60' : ''}`}
      style={{
        transform: 'rotate(-0.6deg)',
      }}
    >
      <Handle
        type="source"
        position={Position.Right}
        className="!h-3 !w-3 !border-2 !border-[#1e293b]"
        style={{ background: agent.color }}
      />
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div
            className={`relative flex h-8 w-8 items-center justify-center rounded-xl border-2 border-[#1e293b] ${active ? 'animate-pulse' : ''}`}
            style={{ background: agent.color }}
          >
            <Bot className="h-4 w-4 text-[#1e293b]" />
          </div>
          <div>
            <div className="font-display text-xs font-bold text-[#1e293b]">{agent.name}</div>
            <div className="font-hand text-[12px] text-[#475569]">
              {agent.status === 'waiting_approval' ? 'chờ duyệt...' : active ? 'đang gọi API!' : 'sẵn sàng'}
            </div>
          </div>
        </div>
        <span className="sketch-pill bg-[#fef08a] px-2 py-0.5 font-mono text-[10px] font-bold text-[#1e293b]">
          {agent.requestCount}
        </span>
      </div>
      {agent.lastIntent && (
        <div
          className="font-hand mt-2 truncate rounded-lg border border-dashed border-[#94a3b8] bg-[#f8fafc] px-2 py-1 text-[12.5px] text-[#334155]"
          title={agent.lastIntent}
        >
          “{agent.lastIntent}”
        </div>
      )}
    </div>
  )
}

interface EndpointNodeData extends Record<string, unknown> {
  endpoint: EndpointNode
  liveBeam?: ActiveBeam
  selected: boolean
  obsCount: number
  noteCount: number
  noteRepliesCount: number
  noteThinking: boolean
}

function priorityDotColor(p: string): string {
  if (p === 'critical') return '#ef4444'
  if (p === 'high') return '#f97316'
  if (p === 'medium') return '#facc15'
  if (p === 'low') return '#38bdf8'
  return '#64748b'
}

function EndpointCardNode({ data }: NodeProps<Node<EndpointNodeData>>) {
  const { endpoint, liveBeam, selected, obsCount, noteCount, noteRepliesCount, noteThinking } = data
  const isOos = endpoint.pinState === 'out_of_scope'
  const isFocus = endpoint.pinState === 'focus'
  const matrixEntries = Object.values(endpoint.authMatrix)

  return (
    <div
      className={`sketch-card sketch-card-hover w-[278px] cursor-pointer p-3 ${
        liveBeam?.state === 'in_flight' || liveBeam?.state === 'waiting' ? 'apilens-endpoint-live' : ''
      } ${
        selected
          ? 'bg-[#e0f2fe] ring-2 ring-[#0284c7] ring-offset-2 ring-offset-[#fdfaf3]'
          : isFocus
          ? 'bg-[#fef9c3]'
          : 'bg-[#fffdf8]'
      } ${isOos ? 'opacity-50' : ''}`}
    >
      <Handle type="target" position={Position.Left} className="!h-2.5 !w-2.5 !border-2 !border-[#1e293b] !bg-[#fde68a]" />
      <Handle type="source" position={Position.Right} className="!h-2.5 !w-2.5 !border-2 !border-[#1e293b] !bg-[#bae6fd]" />

      {/* Top row */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={`rounded-lg border-2 border-[#1e293b] px-1.5 py-0.5 font-mono text-[10px] font-bold ${
              METHOD_BADGE[endpoint.method] ?? METHOD_BADGE.GET
            }`}
          >
            {endpoint.method}
          </span>
          <span className="truncate text-[10.5px] font-bold text-[#64748b]">
            {endpoint.serviceName}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {noteCount > 0 && (
            <span
              className={`sketch-pill flex items-center gap-0.5 px-1.5 py-0.5 text-[9.5px] font-bold ${
                noteThinking
                  ? 'animate-pulse bg-[#bae6fd] text-[#0c4a6e]'
                  : noteRepliesCount > 0
                  ? 'bg-[#e9d5ff] text-[#581c87]'
                  : 'bg-[#fef08a] text-[#713f12]'
              }`}
              title={`${noteCount} sticky note${noteRepliesCount > 0 ? ` · ${noteRepliesCount} phản hồi AI` : ''}`}
            >
              <StickyNote className="h-2.5 w-2.5" />
              {noteCount}
              {noteThinking ? '⏳' : noteRepliesCount > 0 ? '💬' : ''}
            </span>
          )}
          {endpoint.isNew && (
            <span className="sketch-pill flex items-center gap-0.5 bg-[#c7d2fe] px-1.5 py-0.5 text-[9px] font-extrabold text-[#312e81]">
              <Sparkles className="h-2.5 w-2.5" />
              NEW
            </span>
          )}
          {isFocus && <Target className="h-3.5 w-3.5 text-[#d97706]" />}
          {isOos && <EyeOff className="h-3.5 w-3.5 text-[#94a3b8]" />}
          {obsCount > 0 && (
            <span className="sketch-pill bg-[#fecdd3] px-1.5 py-0.5 text-[9.5px] font-bold text-[#9f1239]">
              {obsCount} obs
            </span>
          )}
        </div>
      </div>

      {/* Path */}
      <div className="mt-2 truncate font-mono text-[11.5px] font-bold text-[#1e293b]" title={endpoint.normalizedPath}>
        {endpoint.normalizedPath}
      </div>

      {/* Summary */}
      <div className="font-hand mt-0.5 truncate text-[13px] text-[#475569]">
        {endpoint.summary || `${endpoint.resourceGroup} · ${endpoint.source}`}
      </div>

      {/* Security Vulnerability Badge */}
      {endpoint.vulnStatus !== 'none' && (
        <div
          className={`mt-1.5 flex items-center gap-1 rounded-md border border-[#0c0e13] px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-[#0c0e13] ${
            endpoint.vulnStatus === 'confirmed' ? 'bg-[#fecdd3]' : 'bg-[#fed7aa]'
          }`}
        >
          <ShieldAlert className="h-3 w-3 shrink-0" />
          <span className="truncate">
            {endpoint.vulnStatus === 'confirmed' ? 'CONFIRMED' : 'SUSPECTED'}
            {endpoint.vulnType ? ` · ${endpoint.vulnType}` : ''}
          </span>
        </div>
      )}

      {/* Category & Priority chip */}
      {(endpoint.category || endpoint.priority !== 'medium') && (
        <div className="mt-1.5 flex items-center gap-1.5">
          <span
            className="h-2 w-2 shrink-0 rounded-full border border-[#0c0e13]"
            style={{ backgroundColor: priorityDotColor(endpoint.priority) }}
            title={`Priority: ${endpoint.priority}`}
          />
          <span className="truncate rounded-md border border-[#1e293b]/40 bg-white/10 px-1.5 py-0 font-mono text-[9.5px] font-bold text-[#475569]">
            {endpoint.category || endpoint.priority}
          </span>
        </div>
      )}

      {/* Auth Matrix pills */}
      <div className="mt-2 flex flex-wrap items-center gap-1">
        {matrixEntries.length > 0 ? (
          matrixEntries.slice(0, 4).map((m) => (
            <span
              key={m.profile}
              className={`rounded-md border border-[#1e293b] px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${statusPillClass(m.status)}`}
            >
              {m.profile}:{m.status}
            </span>
          ))
        ) : (
          <span className="font-hand text-[12px] text-[#94a3b8]">chưa test</span>
        )}
      </div>

      {/* Floating live badge */}
      {liveBeam && (
        <div
          className="mt-2 flex items-center justify-between rounded-lg border-2 border-[#1e293b] px-2 py-0.5 font-mono text-[10px] font-bold text-[#1e293b]"
          style={{
            background:
              liveBeam.state === 'in_flight'
                ? '#7dd3fc'
                : liveBeam.state === 'waiting'
                ? '#fde68a'
                : liveBeam.state === 'completed'
                ? '#bbf7d0'
                : '#fecdd3',
          }}
        >
          <span>{liveBeam.agentId}</span>
          <span>{liveBeam.label}</span>
        </div>
      )}
    </div>
  )
}

interface LiveBeamData extends Record<string, unknown> {
  beam: ActiveBeam
}

function LiveBeamEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  markerEnd,
}: EdgeProps<Edge<LiveBeamData>>) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  })
  const beam = data?.beam
  const isFlying = beam?.state === 'in_flight' || beam?.state === 'waiting'
  const strokeColor =
    beam?.state === 'in_flight'
      ? '#0284c7'
      : beam?.state === 'waiting'
      ? '#d97706'
      : beam?.state === 'completed'
      ? '#059669'
      : '#e11d48'

  const pillBg =
    beam?.state === 'in_flight'
      ? '#bae6fd'
      : beam?.state === 'waiting'
      ? '#fde68a'
      : beam?.state === 'completed'
      ? '#bbf7d0'
      : '#fecdd3'

  const badgeText =
    beam?.state === 'in_flight'
      ? `⚡ ${beam.agentId} · ${beam.method}`
      : beam?.state === 'waiting'
      ? `⏳ ${beam.agentId} · WAIT`
      : beam?.state === 'completed'
      ? `✓ ${beam.agentId} · ${beam.label}`
      : `✕ ${beam?.agentId ?? 'ai'} · ${beam?.label ?? 'err'}`

  return (
    <>
      {/* Soft glowing aura under the beam */}
      <path
        d={edgePath}
        fill="none"
        stroke={strokeColor}
        strokeWidth={11}
        strokeOpacity={isFlying ? 0.28 : 0.14}
        strokeLinecap="round"
      />
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        style={{
          stroke: strokeColor,
          strokeWidth: isFlying ? 3.4 : 2.6,
          strokeDasharray: isFlying ? '9 5' : undefined,
        }}
        className={isFlying ? 'apilens-beam-edge' : ''}
      />
      {/* Flying glowing packet orbs along the exact Bezier path */}
      {isFlying && (
        <>
          <circle r="6" fill="#fef08a" stroke="#1e293b" strokeWidth="1.8">
            <animateMotion dur="0.95s" repeatCount="indefinite" path={edgePath} />
          </circle>
          <circle r="4.5" fill={strokeColor} stroke="#fffdf8" strokeWidth="1.4">
            <animateMotion dur="0.95s" begin="0.47s" repeatCount="indefinite" path={edgePath} />
          </circle>
        </>
      )}
      <EdgeLabelRenderer>
        <div
          style={{
            position: 'absolute',
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
            pointerEvents: 'none',
            background: pillBg,
          }}
          className="font-mono rounded-full border-2 border-[#1e293b] px-2.5 py-0.5 text-[10.5px] font-bold text-[#1e293b] shadow-[2px_2px_0_#1e293b]"
        >
          {badgeText}
        </div>
      </EdgeLabelRenderer>
    </>
  )
}

const nodeTypes = {
  agentBeacon: AgentBeaconNode,
  endpointCard: EndpointCardNode,
}

const edgeTypes = {
  liveBeam: LiveBeamEdge,
}

const FALLBACK_COLORS = ['#7dd3fc', '#c4b5fd', '#86efac', '#fde68a', '#fda4af']

function ApiCanvasInner() {
  const {
    theme,
    services,
    endpoints,
    edges,
    agents,
    traces,
    observations,
    notes,
    activeBeams,
    selectedEndpointId,
    selectEndpoint,
    updateEndpoint,
    searchQuery,
    setSearchQuery,
    serviceFilter,
    setServiceFilter,
    categoryFilter,
    setCategoryFilter,
    hideNoise,
    setHideNoise,
    autoClassifyEndpoints,
    setShowImport,
    setShowConnectAi,
    loadDemoWorkspace,
    simulateLiveFlow,
  } = useLensStore()

  const { setCenter, setViewport } = useReactFlow()
  const [autoFollow, setAutoFollow] = useState(true)
  const [showTrails, setShowTrails] = useState(true)
  const [reframeTick, setReframeTick] = useState(0)
  const [ignoreSavedPositions, setIgnoreSavedPositions] = useState(false)
  const [vulnMode, setVulnMode] = useState(false)
  const [vulnTypeFilter, setVulnTypeFilter] = useState<string>('all')
  const lastFollowedBeamRef = useRef<string | null>(null)
  const lastReframedKeyRef = useRef<string>('')

  const vulnEndpoints = useMemo(
    () => endpoints.filter((e) => e.vulnStatus && e.vulnStatus !== 'none'),
    [endpoints]
  )

  const vulnTypeCounts = useMemo(() => {
    const map = new Map<string, number>()
    for (const ep of vulnEndpoints) {
      const vt = ep.vulnType?.trim() || 'Chưa gắn loại'
      map.set(vt, (map.get(vt) ?? 0) + 1)
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1])
  }, [vulnEndpoints])

  // Track which categories currently have active or very recent AI requests (<= 60s)
  const liveCategories = useMemo(() => {
    const map = new Map<string, { flying: boolean; count: number }>()
    const epById = new Map(endpoints.map((e) => [e.id, e]))
    for (const b of Object.values(activeBeams)) {
      const ep = epById.get(b.endpointId)
      if (!ep) continue
      const cat = ep.category?.trim() || 'Chưa phân loại'
      const cur = map.get(cat) ?? { flying: false, count: 0 }
      if (b.state === 'in_flight' || b.state === 'waiting') cur.flying = true
      cur.count += 1
      map.set(cat, cur)
    }
    const cutoff = Date.now() - 60_000
    for (const t of traces.slice(0, 40)) {
      if (Date.parse(t.createdAt) < cutoff) continue
      const ep = epById.get(t.endpointId)
      if (!ep) continue
      const cat = ep.category?.trim() || 'Chưa phân loại'
      const cur = map.get(cat) ?? { flying: false, count: 0 }
      cur.count += 1
      map.set(cat, cur)
    }
    return map
  }, [endpoints, activeBeams, traces])

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>()
    for (const ep of endpoints) {
      const cat = ep.category?.trim() || 'Chưa phân loại'
      map.set(cat, (map.get(cat) ?? 0) + 1)
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1])
  }, [endpoints])

  const noiseCount = useMemo(
    () => endpoints.filter((e) => e.priority === 'noise').length,
    [endpoints]
  )

  const filteredEndpoints = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return endpoints.filter((ep) => {
      if (vulnMode) {
        if (ep.vulnStatus === 'none' || !ep.vulnStatus) return false
        const vt = ep.vulnType?.trim() || 'Chưa gắn loại'
        if (vulnTypeFilter !== 'all' && vt !== vulnTypeFilter) return false
      } else {
        if (hideNoise && ep.priority === 'noise') return false
        const epCat = ep.category?.trim() || 'Chưa phân loại'
        if (categoryFilter !== 'all' && epCat !== categoryFilter) return false
      }
      if (serviceFilter !== 'all' && ep.serviceName !== serviceFilter) return false
      const epCat = ep.category?.trim() || 'Chưa phân loại'
      if (
        q &&
        !ep.normalizedPath.toLowerCase().includes(q) &&
        !ep.serviceName.toLowerCase().includes(q) &&
        !ep.summary.toLowerCase().includes(q) &&
        !epCat.toLowerCase().includes(q) &&
        !(ep.vulnType || '').toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })
  }, [endpoints, searchQuery, serviceFilter, categoryFilter, hideNoise, vulnMode, vulnTypeFilter])

  const obsCountByEndpoint = useMemo(() => {
    const map = new Map<string, number>()
    for (const o of observations) {
      map.set(o.endpointId, (map.get(o.endpointId) ?? 0) + 1)
    }
    return map
  }, [observations])

  const noteMetaByEndpoint = useMemo(() => {
    const map = new Map<string, { count: number; replies: number; thinking: boolean }>()
    for (const n of notes) {
      if (!n.endpointId) continue
      const cur = map.get(n.endpointId) ?? { count: 0, replies: 0, thinking: false }
      cur.count += 1
      cur.replies += (n.replies ?? []).filter((r) => r.role === 'answer').length
      if (n.aiStatus === 'thinking') cur.thinking = true
      map.set(n.endpointId, cur)
    }
    return map
  }, [notes])

  const beamByEndpoint = useMemo(() => {
    const map = new Map<string, ActiveBeam>()
    for (const b of Object.values(activeBeams)) {
      map.set(b.endpointId, b)
    }
    return map
  }, [activeBeams])

  const liveAgentIds = useMemo(() => {
    const set = new Set<string>()
    for (const b of Object.values(activeBeams)) {
      if (b.state === 'in_flight' || b.state === 'waiting') set.add(b.agentId)
    }
    return set
  }, [activeBeams])

  const { computedNodes, flowEdges } = useMemo(() => {
    const sorted = filteredEndpoints.slice().sort((a, b) => {
      const s = a.serviceName.localeCompare(b.serviceName)
      if (s !== 0) return s
      const r = a.resourceGroup.localeCompare(b.resourceGroup)
      if (r !== 0) return r
      return a.normalizedPath.localeCompare(b.normalizedPath)
    })

    const epSet = new Set(sorted.map((e) => e.id))
    const byService = new Map<string, EndpointNode[]>()
    for (const ep of sorted) {
      const list = byService.get(ep.serviceName) ?? []
      list.push(ep)
      byService.set(ep.serviceName, list)
    }

    // Guarantee an AgentBeacon node exists for every real agent, active beam agent, and recent trace agent
    const agentMap = new Map<string, AgentNode>()
    for (const a of agents) agentMap.set(a.id, a)
    const ensureAgent = (id: string) => {
      if (!agentMap.has(id)) {
        const color = FALLBACK_COLORS[agentMap.size % FALLBACK_COLORS.length]
        agentMap.set(id, {
          id,
          name: id,
          color,
          status: liveAgentIds.has(id) ? 'active' : 'idle',
          currentEndpointId: null,
          lastIntent: '',
          requestCount: 0,
          lastActiveAt: new Date().toISOString(),
        })
      }
    }
    for (const b of Object.values(activeBeams)) ensureAgent(b.agentId)
    for (const t of traces.slice(0, 12)) ensureAgent(t.agentId)

    const hasActiveFilter =
      categoryFilter !== 'all' ||
      serviceFilter !== 'all' ||
      hideNoise ||
      searchQuery.trim() !== ''

    const START_Y = 148
    const COL_W = 310
    const ROW_H = 152
    const FILTERED_COLS = 4
    const MAX_ROWS_PER_SERVICE_COL = 8

    const allAgents = Array.from(agentMap.values())
    const rNodes: Node[] = []
    allAgents.forEach((a, idx) => {
      rNodes.push({
        id: `agent::${a.id}`,
        type: 'agentBeacon',
        position: { x: 40, y: START_Y + idx * 144 },
        data: { agent: a, isLive: liveAgentIds.has(a.id) },
        draggable: true,
      })
    })

    const baseEpX = allAgents.length > 0 ? 350 : 48
    if (hasActiveFilter) {
      // Clean 4-column grid when filtering/searching/hiding noise (ignore stale posX/posY so cards never drift)
      sorted.forEach((ep, idx) => {
        const col = idx % FILTERED_COLS
        const row = Math.floor(idx / FILTERED_COLS)
        rNodes.push({
          id: ep.id,
          type: 'endpointCard',
          position: { x: baseEpX + col * COL_W, y: START_Y + row * ROW_H },
          data: {
            endpoint: ep,
            liveBeam: beamByEndpoint.get(ep.id),
            selected: selectedEndpointId === ep.id,
            obsCount: obsCountByEndpoint.get(ep.id) ?? 0,
            noteCount: noteMetaByEndpoint.get(ep.id)?.count ?? 0,
            noteRepliesCount: noteMetaByEndpoint.get(ep.id)?.replies ?? 0,
            noteThinking: noteMetaByEndpoint.get(ep.id)?.thinking ?? false,
          },
        })
      })
    } else {
      // Unfiltered: group by serviceName and wrap large services into sub-columns (max 8 rows per column)
      let colIdx = 0
      for (const [, list] of byService) {
        const numSubCols = Math.max(1, Math.ceil(list.length / MAX_ROWS_PER_SERVICE_COL))
        list.forEach((ep, idx) => {
          const subCol = Math.floor(idx / MAX_ROWS_PER_SERVICE_COL)
          const rowIdx = idx % MAX_ROWS_PER_SERVICE_COL
          const autoX = baseEpX + (colIdx + subCol) * COL_W
          const autoY = START_Y + rowIdx * ROW_H
          const useSaved = !ignoreSavedPositions && ep.posX !== null && ep.posY !== null
          rNodes.push({
            id: ep.id,
            type: 'endpointCard',
            position: useSaved ? { x: ep.posX as number, y: ep.posY as number } : { x: autoX, y: autoY },
            data: {
              endpoint: ep,
              liveBeam: beamByEndpoint.get(ep.id),
              selected: selectedEndpointId === ep.id,
              obsCount: obsCountByEndpoint.get(ep.id) ?? 0,
              noteCount: noteMetaByEndpoint.get(ep.id)?.count ?? 0,
              noteRepliesCount: noteMetaByEndpoint.get(ep.id)?.replies ?? 0,
              noteThinking: noteMetaByEndpoint.get(ep.id)?.thinking ?? false,
            },
          })
        })
        colIdx += numSubCols
      }
    }

    const fEdges: Edge[] = []
    for (const ed of edges) {
      if (!epSet.has(ed.sourceEndpointId) || !epSet.has(ed.targetEndpointId)) continue
      fEdges.push({
        id: ed.id,
        source: ed.sourceEndpointId,
        target: ed.targetEndpointId,
        label: ed.paramTarget || ed.jsonPathSource || ed.kind,
        type: 'smoothstep',
        style: { stroke: '#64748b', strokeWidth: 2, strokeDasharray: '6 4' },
        labelStyle: { fill: '#1e293b', fontSize: 11, fontWeight: 700, fontFamily: 'Patrick Hand, cursive' },
        labelBgStyle: { fill: '#fef9c3', fillOpacity: 1, stroke: '#1e293b', strokeWidth: 1.5 },
        labelBgPadding: [6, 3],
        labelBgBorderRadius: 8,
        markerEnd: { type: MarkerType.ArrowClosed, color: '#1e293b' },
      })
    }

    // Persistent subtle recent Agent -> API trails
    const activePairKeys = new Set(Object.values(activeBeams).map((b) => `${b.agentId}::${b.endpointId}`))
    if (showTrails) {
      const seenTrail = new Set<string>()
      for (const tr of traces.slice(0, 20)) {
        if (!epSet.has(tr.endpointId)) continue
        const key = `${tr.agentId}::${tr.endpointId}`
        if (seenTrail.has(key) || activePairKeys.has(key)) continue
        seenTrail.add(key)
        const ag = agentMap.get(tr.agentId)
        fEdges.push({
          id: `trail::${key}`,
          source: `agent::${tr.agentId}`,
          target: tr.endpointId,
          type: 'default',
          style: {
            stroke: ag?.color || '#94a3b8',
            strokeWidth: 1.8,
            strokeDasharray: '4 6',
            opacity: 0.45,
          },
        })
      }
    }

    // Live animated beams with flying SVG packet orbs
    for (const beam of Object.values(activeBeams)) {
      if (!epSet.has(beam.endpointId)) continue
      fEdges.push({
        id: `beam::${beam.id}`,
        source: `agent::${beam.agentId}`,
        target: beam.endpointId,
        type: 'liveBeam',
        data: { beam },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color:
            beam.state === 'in_flight'
              ? '#0284c7'
              : beam.state === 'waiting'
              ? '#d97706'
              : beam.state === 'completed'
              ? '#059669'
              : '#e11d48',
        },
        zIndex: 50,
      })
    }

    return { computedNodes: rNodes, flowEdges: fEdges }
  }, [
    filteredEndpoints,
    agents,
    traces,
    edges,
    activeBeams,
    beamByEndpoint,
    liveAgentIds,
    selectedEndpointId,
    obsCountByEndpoint,
    noteMetaByEndpoint,
    showTrails,
    categoryFilter,
    serviceFilter,
    hideNoise,
    searchQuery,
    ignoreSavedPositions,
  ])

  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<Node>(computedNodes)

  useEffect(() => {
    setRfNodes(computedNodes)
  }, [computedNodes, setRfNodes])

  // Frame visible cards neatly at default 80% zoom when opening canvas, switching category/service, or clicking "Sắp gọn"
  useEffect(() => {
    const epNodes = computedNodes.filter((n) => n.type === 'endpointCard')
    if (epNodes.length === 0) return
    const key = `${categoryFilter}|${serviceFilter}|${hideNoise}|${reframeTick}|${endpoints.length > 0 ? 'loaded' : 'empty'}`
    if (lastReframedKeyRef.current === key) return
    lastReframedKeyRef.current = key

    const hasFilter = categoryFilter !== 'all' || serviceFilter !== 'all' || hideNoise || searchQuery.trim() !== ''
    const targetNodes = hasFilter ? epNodes : computedNodes
    const minX = Math.min(...targetNodes.map((n) => n.position.x))
    const minY = Math.min(...targetNodes.map((n) => n.position.y))
    const zoom = 0.8

    const timer = window.setTimeout(() => {
      setViewport(
        {
          x: 48 - minX * zoom,
          y: 128 - minY * zoom,
          zoom,
        },
        { duration: 350 }
      )
    }, 30)
    return () => window.clearTimeout(timer)
  }, [categoryFilter, serviceFilter, hideNoise, reframeTick, endpoints.length, searchQuery, computedNodes, setViewport])

  const handleTidyLayout = useCallback(() => {
    setIgnoreSavedPositions(true)
    setReframeTick((t) => t + 1)
  }, [])

  // Auto-Follow AI camera panning when a new live beam starts
  useEffect(() => {
    if (!autoFollow) return
    const active = Object.values(activeBeams).find((b) => b.state === 'in_flight' || b.state === 'waiting')
    if (!active || lastFollowedBeamRef.current === active.id) return
    lastFollowedBeamRef.current = active.id
    const targetNode = rfNodes.find((n) => n.id === active.endpointId)
    if (targetNode) {
      setCenter(targetNode.position.x + 120, targetNode.position.y + 55, { zoom: 1, duration: 550 })
    }
  }, [activeBeams, autoFollow, rfNodes, setCenter])

  const onNodeDragStop = useCallback(
    (_ev: MouseEvent | TouchEvent, node: Node) => {
      if (node.type === 'endpointCard') {
        void updateEndpoint(node.id, { posX: Math.round(node.position.x), posY: Math.round(node.position.y) })
      }
    },
    [updateEndpoint]
  )

  const liveFlying = Object.values(activeBeams).find((b) => b.state === 'in_flight' || b.state === 'waiting')
  const liveEndpoint = liveFlying ? endpoints.find((e) => e.id === liveFlying.endpointId) : null

  return (
    <div className="sketch-paper relative h-full w-full">
      {/* Floating Filter & Live Controls Toolbar */}
      <div className="pointer-events-none absolute left-4 right-4 top-4 z-10 flex flex-wrap items-center gap-2">
        <div className="sketch-card pointer-events-auto flex items-center gap-2 bg-[#fffdf8] px-3 py-1.5">
          <Search className="h-3.5 w-3.5 text-[#475569]" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm path, service, ghi chú..."
            className="w-44 bg-transparent text-xs font-semibold text-[#1e293b] placeholder-[#94a3b8] outline-none"
          />
        </div>

        <div className="sketch-card pointer-events-auto flex items-center gap-1.5 bg-[#fef9c3] px-2.5 py-1.5">
          <Layers className="h-3.5 w-3.5 text-[#1e293b]" />
          <select
            value={serviceFilter}
            onChange={(e) => setServiceFilter(e.target.value)}
            className="font-display bg-transparent text-xs font-semibold text-[#1e293b] outline-none"
          >
            <option value="all">Tất cả Services ({services.length})</option>
            {services.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name} ({s.testedCount}/{s.endpointCount})
              </option>
            ))}
          </select>
        </div>

        <div className="pointer-events-auto ml-auto flex flex-wrap items-center gap-1.5">
          <button
            onClick={handleTidyLayout}
            className="sketch-btn font-display flex items-center gap-1 bg-[#fef08a] px-2.5 py-1.5 text-[11px] font-bold text-[#0c0e13]"
            title="Sắp xếp lại thành lưới gọn gàng & đưa góc nhìn về 80%"
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            Sắp gọn
          </button>

          <button
            onClick={() => setAutoFollow((v) => !v)}
            className={`sketch-btn font-display flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold ${
              autoFollow ? 'bg-[#bae6fd] text-[#0c4a6e]' : 'bg-[#fffdf8] text-[#64748b]'
            }`}
            title="Tự động lia camera theo request AI đang chạy"
          >
            <Compass className="h-3.5 w-3.5" />
            Auto-Follow
          </button>

          <button
            onClick={() => setShowTrails((v) => !v)}
            className={`sketch-btn font-display flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold ${
              showTrails ? 'bg-[#e9d5ff] text-[#581c87]' : 'bg-[#fffdf8] text-[#64748b]'
            }`}
            title="Hiện vết đường đi gần nhất của AI"
          >
            <Route className="h-3.5 w-3.5" />
            Trails
          </button>

          <button
            onClick={() => void simulateLiveFlow()}
            className="sketch-btn font-display flex items-center gap-1 bg-[#bbf7d0] px-3 py-1.5 text-[11px] font-bold text-[#14532d]"
            title="Chạy thử luồng beam AGY → OpenCode → AGY → Note ngay trên Canvas"
          >
            <Play className="h-3.5 w-3.5" />
            Test Live Flow
          </button>
        </div>

        {/* Row 2: Category Classification Pills + Live AI Badge + Security Vuln Mode */}
        {endpoints.length > 0 && (
          <div className="pointer-events-auto flex w-full flex-wrap items-center gap-1.5">
            <button
              onClick={() => {
                setVulnMode(false)
                setVulnTypeFilter('all')
                setCategoryFilter('all')
                setHideNoise(false)
              }}
              className={`sketch-pill font-display px-2.5 py-0.5 text-[10.5px] font-bold transition ${
                !vulnMode && categoryFilter === 'all' && !hideNoise
                  ? 'bg-[#facc15] text-[#0c0e13]'
                  : 'bg-[#fffdf8] text-[#475569]'
              }`}
            >
              Tất cả API ({endpoints.length})
            </button>

            <button
              onClick={() => {
                setVulnMode((v) => !v)
                setVulnTypeFilter('all')
                setReframeTick((t) => t + 1)
              }}
              className={`sketch-pill font-display flex items-center gap-1 px-2.5 py-0.5 text-[10.5px] font-bold transition ${
                vulnMode
                  ? 'bg-[#fecdd3] text-[#0c0e13] ring-2 ring-[#ef4444]'
                  : vulnEndpoints.length > 0
                  ? 'bg-[#fed7aa] text-[#0c0e13]'
                  : 'bg-[#fffdf8] text-[#475569]'
              }`}
              title="Lọc riêng các API nghi ngờ / xác nhận dính lỗ hổng bảo mật"
            >
              <ShieldAlert className="h-3 w-3" />
              Lỗ hổng bảo mật ({vulnEndpoints.length})
            </button>

            {vulnMode ? (
              <>
                <button
                  onClick={() => setVulnTypeFilter('all')}
                  className={`sketch-pill font-display px-2.5 py-0.5 text-[10.5px] font-bold ${
                    vulnTypeFilter === 'all' ? 'bg-[#facc15] text-[#0c0e13]' : 'bg-[#fffdf8] text-[#475569]'
                  }`}
                >
                  Mọi loại lỗ hổng ({vulnEndpoints.length})
                </button>
                {vulnTypeCounts.map(([vt, count]) => (
                  <button
                    key={vt}
                    onClick={() => setVulnTypeFilter(vulnTypeFilter === vt ? 'all' : vt)}
                    className={`sketch-pill font-display px-2.5 py-0.5 text-[10.5px] font-bold ${
                      vulnTypeFilter === vt ? 'bg-[#fecdd3] text-[#0c0e13]' : 'bg-[#fffdf8] text-[#475569]'
                    }`}
                  >
                    {vt} ({count})
                  </button>
                ))}
              </>
            ) : (
              <>
                {categoryCounts.slice(0, 7).map(([cat, count]) => {
                  const live = liveCategories.get(cat)
                  return (
                    <button
                      key={cat}
                      onClick={() => setCategoryFilter(categoryFilter === cat ? 'all' : cat)}
                      className={`sketch-pill font-display flex items-center gap-1 px-2.5 py-0.5 text-[10.5px] font-bold transition ${
                        categoryFilter === cat
                          ? 'bg-[#bae6fd] text-[#0c0e13]'
                          : 'bg-[#fffdf8] text-[#475569]'
                      }`}
                    >
                      {live && (
                        <span
                          className={`inline-block h-2 w-2 rounded-full border border-[#0c0e13] ${
                            live.flying ? 'animate-ping bg-[#4ade80]' : 'bg-[#facc15]'
                          }`}
                          title={`AI đang gọi ${live.count} request trong category này`}
                        />
                      )}
                      <span>{cat} ({count})</span>
                      {live?.flying && <span className="text-[9.5px]">⚡</span>}
                    </button>
                  )
                })}

                <button
                  onClick={() => setHideNoise(!hideNoise)}
                  className={`sketch-pill font-display flex items-center gap-1 px-2.5 py-0.5 text-[10.5px] font-bold transition ${
                    hideNoise ? 'bg-[#fecdd3] text-[#0c0e13]' : 'bg-[#fffdf8] text-[#64748b]'
                  }`}
                  title="Lọc ẩn các API nhiễu (health, actuator, swagger...)"
                >
                  <Filter className="h-3 w-3" />
                  {hideNoise ? `Đang ẩn Noise (${noiseCount})` : `Ẩn Noise (${noiseCount})`}
                </button>

                <button
                  onClick={() => void autoClassifyEndpoints()}
                  className="sketch-pill font-display flex items-center gap-1 bg-[#e9d5ff] px-2.5 py-0.5 text-[10.5px] font-bold text-[#0c0e13]"
                  title="Tự động phân loại nhóm & mức ưu tiên cho toàn bộ API"
                >
                  <Wand2 className="h-3 w-3" />
                  Phân loại tự động
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Top-center Live Execution Banner */}
      {liveFlying && (
        <div className="sketch-card pointer-events-none absolute left-1/2 top-28 z-20 flex -translate-x-1/2 items-center gap-2 bg-[#bae6fd] px-4 py-1.5 text-xs font-bold text-[#0c0e13]">
          <Bot className="h-4 w-4 animate-bounce" />
          <span className="font-display">{liveFlying.agentId}</span>
          <span className="font-hand text-[15px]">
            {liveFlying.state === 'waiting' ? 'đang chờ duyệt' : 'đang gọi'}
          </span>
          <span className="rounded border border-[#1e293b] bg-white/80 px-1.5 font-mono text-[10.5px]">
            {liveFlying.method} {liveEndpoint?.normalizedPath || liveFlying.endpointId}
          </span>
        </div>
      )}

      {endpoints.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center overflow-y-auto px-6 py-10 text-center">
          <div className="apilens-float mb-3">
            <svg viewBox="0 0 240 120" className="h-28 w-56" aria-hidden="true">
              <circle cx="42" cy="64" r="22" fill="#bae6fd" stroke="#1e293b" strokeWidth="2.5" />
              <text x="42" y="68" textAnchor="middle" fontSize="11" fontWeight="700" fill="#0c4a6e" fontFamily="JetBrains Mono, monospace">GET</text>
              <rect x="172" y="24" width="52" height="30" rx="10" fill="#bbf7d0" stroke="#1e293b" strokeWidth="2.5" transform="rotate(6 198 39)" />
              <text x="198" y="43" textAnchor="middle" fontSize="10" fontWeight="700" fill="#14532d" fontFamily="JetBrains Mono, monospace" transform="rotate(6 198 39)">POST</text>
              <rect x="166" y="74" width="56" height="30" rx="6" fill="#fef08a" stroke="#1e293b" strokeWidth="2.5" transform="rotate(-4 194 89)" />
              <text x="194" y="93" textAnchor="middle" fontSize="11" fontWeight="700" fill="#713f12" fontFamily="Patrick Hand, cursive" transform="rotate(-4 194 89)">Note!</text>
              <path d="M64 60 Q90 48 100 54" fill="none" stroke="#1e293b" strokeWidth="2.2" strokeDasharray="5 4" />
              <path d="M142 52 Q158 46 172 42" fill="none" stroke="#1e293b" strokeWidth="2.2" strokeDasharray="5 4" />
              <path d="M142 68 Q154 78 166 84" fill="none" stroke="#1e293b" strokeWidth="2.2" strokeDasharray="5 4" />
              <circle cx="118" cy="56" r="24" fill="#fffdf8" stroke="#1e293b" strokeWidth="3" />
              <circle cx="118" cy="56" r="18" fill="#e0f2fe" stroke="#1e293b" strokeWidth="2" />
              <circle cx="112" cy="54" r="2.4" fill="#1e293b" />
              <circle cx="124" cy="54" r="2.4" fill="#1e293b" />
              <circle cx="107" cy="59" r="3" fill="#fbcfe8" />
              <circle cx="129" cy="59" r="3" fill="#fbcfe8" />
              <path d="M113 62 Q118 67 123 62" fill="none" stroke="#1e293b" strokeWidth="2.2" strokeLinecap="round" />
              <path d="M135 74 L152 94" stroke="#1e293b" strokeWidth="7" strokeLinecap="round" />
              <path d="M135 74 L152 94" stroke="#fb923c" strokeWidth="3.2" strokeLinecap="round" />
              <path d="M78 24 L80 30 L86 32 L80 34 L78 40 L76 34 L70 32 L76 30 Z" fill="#fde047" stroke="#1e293b" strokeWidth="1.5" />
              <path d="M150 14 L151.5 18 L156 19.5 L151.5 21 L150 25 L148.5 21 L144 19.5 L148.5 18 Z" fill="#f9a8d4" stroke="#1e293b" strokeWidth="1.3" />
            </svg>
          </div>

          <h2 className="font-display text-2xl font-bold text-[#1e293b]">
            Sổ tay bản đồ API đã sẵn sàng!
          </h2>
          <p className="font-hand mt-1 max-w-lg text-[17px] leading-snug text-[#475569]">
            Mở bất kỳ thư mục nào ở tab <b>Workspace</b> để tự tạo vault <b>.apilens/</b> như Obsidian — hoặc nạp Demo / Import ngay tại đây!
          </p>

          <div className="mt-6 grid max-w-3xl grid-cols-1 gap-4 text-left sm:grid-cols-3">
            <div className="sketch-sticky relative bg-[#fef9c3] p-3.5" style={{ transform: 'rotate(-1.2deg)' }}>
              <span className="washi-tape absolute -top-2.5 left-1/2 h-4 w-14 -translate-x-1/2 -rotate-2" />
              <div className="font-display text-xs font-bold text-[#854d0e]">1. Mở Folder / Import</div>
              <p className="font-hand mt-1 text-[15px] leading-snug text-[#1e293b]">
                Mở project trong Workspace tự sinh `.apilens/` (giống `.obsidian/`), hoặc import Excel/OpenAPI.
              </p>
            </div>
            <div className="sketch-sticky relative bg-[#dcfce7] p-3.5" style={{ transform: 'rotate(1deg)' }}>
              <span className="washi-tape absolute -top-2.5 left-1/2 h-4 w-14 -translate-x-1/2 rotate-2" />
              <div className="font-display text-xs font-bold text-[#166534]">2. Kết nối OpenCode / AGY</div>
              <p className="font-hand mt-1 text-[15px] leading-snug text-[#1e293b]">
                Đã sẵn MCP toàn cục! Mở terminal trong Workspace gõ prompt là tia sáng bay live ngay.
              </p>
            </div>
            <div className="sketch-sticky relative bg-[#fce7f3] p-3.5" style={{ transform: 'rotate(-0.8deg)' }}>
              <span className="washi-tape absolute -top-2.5 left-1/2 h-4 w-14 -translate-x-1/2 -rotate-1" />
              <div className="font-display text-xs font-bold text-[#9d174d]">3. Take Note & Nối Dots</div>
              <p className="font-hand mt-1 text-[15px] leading-snug text-[#1e293b]">
                Ghi chú ở tab Notes hoặc thẳng vào `.apilens/notes/*.md` — tự sync lên Brainstorm Board!
              </p>
            </div>
          </div>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <button
              onClick={() => setShowImport(true)}
              className="sketch-btn font-display flex items-center gap-2 bg-[#bbf7d0] px-4 py-2.5 text-xs font-bold text-[#14532d]"
            >
              <FileSpreadsheet className="h-4 w-4" />
              Import Excel / Spec
            </button>
            <button
              onClick={() => void loadDemoWorkspace()}
              className="sketch-btn font-display flex items-center gap-2 bg-[#fef08a] px-4 py-2.5 text-xs font-bold text-[#713f12]"
            >
              <Sparkles className="h-4 w-4" />
              Load Demo để thử ngay
            </button>
            <button
              onClick={() => setShowConnectAi(true)}
              className="sketch-btn font-display flex items-center gap-2 bg-[#e9d5ff] px-4 py-2.5 text-xs font-bold text-[#581c87]"
            >
              <PlugZap className="h-4 w-4" />
              Kết nối OpenCode / AGY
            </button>
          </div>
        </div>
      ) : (
        <ReactFlow
          nodes={rfNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onNodeClick={(_ev, node) => {
            if (node.type === 'endpointCard') selectEndpoint(node.id)
          }}
          onNodeDragStop={onNodeDragStop}
          defaultViewport={{ x: 0, y: 0, zoom: 0.8 }}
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
          <MiniMap
            nodeColor={(n) => (n.type === 'agentBeacon' ? '#fde047' : '#bae6fd')}
            nodeStrokeColor={theme === 'dark' ? '#facc15' : '#1e293b'}
            nodeStrokeWidth={2}
            maskColor={theme === 'dark' ? 'rgba(12, 14, 19, 0.72)' : 'rgba(253, 250, 243, 0.72)'}
          />
        </ReactFlow>
      )}
    </div>
  )
}

export function ApiCanvasView() {
  return (
    <ReactFlowProvider>
      <ApiCanvasInner />
    </ReactFlowProvider>
  )
}
