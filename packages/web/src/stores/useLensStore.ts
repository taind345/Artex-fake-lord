import { create } from 'zustand'
import type {
  ActivityEvent,
  AgentNode,
  ApiNote,
  ApprovalItem,
  AuthProfilePublic,
  EndpointEdge,
  EndpointNode,
  EndpointPriority,
  FullSnapshot,
  GovernanceConfig,
  HarnessStatus,
  HttpMethod,
  HypothesisNode,
  NoteAuthorKind,
  NoteColor,
  NoteLink,
  ObservationNode,
  OpenCodeAgentInfo,
  OpenCodeMessageItem,
  OpenCodePermissionRequest,
  OpenCodeSessionInfo,
  PinState,
  ProjectStoreStatus,
  ReportDoc,
  ReportSeverity,
  ReportStatus,
  ServiceNode,
  TerminalInfo,
  TerminalPreset,
  TraceRecord,
  VulnStatus,
  WsEvent,
} from '@apilens/shared'

export type LensTab = 'harness' | 'workspace' | 'canvas' | 'brainstorm' | 'flow' | 'matrix' | 'observations' | 'reports' | 'guide'

export interface ActiveBeam {
  id: string
  agentId: string
  endpointId: string
  color: string
  method: HttpMethod
  label: string
  status?: number
  durationMs?: number
  state: 'in_flight' | 'completed' | 'error' | 'waiting'
}

interface LensStore {
  connected: boolean
  activeTab: LensTab
  services: ServiceNode[]
  endpoints: EndpointNode[]
  edges: EndpointEdge[]
  agents: AgentNode[]
  hypotheses: HypothesisNode[]
  traces: TraceRecord[]
  observations: ObservationNode[]
  notes: ApiNote[]
  noteLinks: NoteLink[]
  reports: ReportDoc[]
  selectedReportId: string | null
  reportsDir: string | null
  profiles: AuthProfilePublic[]
  approvals: ApprovalItem[]
  governance: GovernanceConfig

  selectedEndpointId: string | null
  selectedTraceId: string | null
  compareTraceA: string | null
  compareTraceB: string | null
  searchQuery: string
  serviceFilter: string
  categoryFilter: string
  priorityFilter: string
  hideNoise: boolean
  agentFilter: string
  activeBeams: Record<string, ActiveBeam>

  theme: 'dark' | 'light'
  brainstormBoardMode: 'canvas' | 'columns'
  brainstormAuthorFilter: 'human' | 'ai' | 'pinned' | 'all'
  harnessStatus: HarnessStatus | null
  ocAgents: OpenCodeAgentInfo[]
  ocSessions: OpenCodeSessionInfo[]
  ocMessages: OpenCodeMessageItem[]
  ocPermissions: OpenCodePermissionRequest[]
  ocLastMessagePing: number

  showApprovals: boolean
  showImport: boolean
  showSettings: boolean
  showConnectAi: boolean
  sidebarCollapsed: boolean
  workspaceRoot: string | null
  recentRoots: string[]
  suggestedRoots: string[]
  terminals: TerminalInfo[]
  activeTerminalId: string | null
  activities: ActivityEvent[]
  projectStore: ProjectStoreStatus | null
  showActivityDock: boolean
  toast: { id: number; text: string; tone: 'info' | 'success' | 'warn' } | null

  setTab: (tab: LensTab) => void
  toggleTheme: () => void
  setBrainstormBoardMode: (mode: 'canvas' | 'columns') => void
  setBrainstormAuthorFilter: (filter: 'human' | 'ai' | 'pinned' | 'all') => void
  toggleSidebar: () => void
  selectEndpoint: (id: string | null) => void
  selectTrace: (id: string | null) => void
  setCompareTraces: (a: string | null, b: string | null) => void
  setSearchQuery: (q: string) => void
  setServiceFilter: (svc: string) => void
  setCategoryFilter: (cat: string) => void
  setPriorityFilter: (prio: string) => void
  setHideNoise: (v: boolean) => void
  setAgentFilter: (agent: string) => void
  setShowApprovals: (v: boolean) => void
  setShowImport: (v: boolean) => void
  setShowSettings: (v: boolean) => void
  setShowConnectAi: (v: boolean) => void
  pushToast: (text: string, tone?: 'info' | 'success' | 'warn') => void

  connectWs: () => void
  refreshSnapshot: () => Promise<void>
  updateGovernance: (patch: Partial<GovernanceConfig>) => Promise<void>
  decideApproval: (id: string, decision: 'approve' | 'reject', allowMethodInSession?: boolean) => Promise<void>
  updateEndpoint: (
    id: string,
    patch: {
      pinState?: PinState
      category?: string
      priority?: EndpointPriority
      vulnStatus?: VulnStatus
      vulnType?: string
      notes?: string
      posX?: number
      posY?: number
    }
  ) => Promise<void>
  autoClassifyEndpoints: () => Promise<void>
  classifyEndpoints: (
    updates: Array<{
      id: string
      category?: string
      priority?: EndpointPriority
      vulnStatus?: VulnStatus
      vulnType?: string
      tags?: string[]
    }>
  ) => Promise<void>
  sendManualRequest: (input: {
    method: HttpMethod
    url: string
    profile: string
    headers?: Record<string, string>
    body?: string
    intent: string
    parentTraceId?: string
  }) => Promise<TraceRecord>
  extractRoutesFromTrace: (traceId: string) => Promise<{ added: number }>
  resetSession: (clearAssets?: boolean) => Promise<void>

  createNote: (input: {
    endpointId?: string | null
    traceId?: string | null
    title: string
    content: string
    color?: NoteColor
    tags?: string[]
    authorKind?: NoteAuthorKind
    authorName?: string
    pinned?: boolean
    posX?: number | null
    posY?: number | null
  }) => Promise<ApiNote | null>
  updateNote: (
    id: string,
    patch: Partial<{
      endpointId: string | null
      title: string
      content: string
      color: NoteColor
      tags: string[]
      pinned: boolean
      posX: number | null
      posY: number | null
    }>
  ) => Promise<ApiNote | null>
  deleteNote: (id: string) => Promise<void>
  askAiOnNote: (noteId: string, question: string, target?: 'btw' | 'agy' | 'opencode' | 'terminal') => Promise<ApiNote | null>
  sendNoteToAi: (noteId: string) => Promise<void>
  fetchHarnessStatus: () => Promise<void>
  reconnectHarness: () => Promise<void>
  fetchOcAgents: () => Promise<void>
  fetchOcSessions: () => Promise<void>
  createOcSession: (title?: string) => Promise<OpenCodeSessionInfo | null>
  attachOcSession: (sessionId: string) => Promise<void>
  setOcSessionAgent: (sessionId: string, agent: string) => Promise<boolean>
  fetchOcMessages: (sessionId: string) => Promise<void>
  sendOcPrompt: (sessionId: string, text: string, files?: Array<{ uri: string; name?: string }>) => Promise<boolean>
  interruptOcSession: (sessionId: string) => Promise<void>
  replyOcPermission: (sessionId: string, requestId: string, decision: 'once' | 'always' | 'reject') => Promise<void>
  createNoteLink: (input: {
    sourceNoteId: string
    targetNoteId: string
    label?: string
    color?: string
  }) => Promise<NoteLink | null>
  updateNoteLink: (id: string, patch: { label?: string; color?: string }) => Promise<NoteLink | null>
  deleteNoteLink: (id: string) => Promise<void>
  loadDemoWorkspace: () => Promise<void>

  fetchWorkspace: () => Promise<void>
  openWorkspace: (dirPath: string) => Promise<boolean>
  pickWorkspaceFolder: () => Promise<string | null>
  fetchTerminals: () => Promise<void>
  spawnTerminal: (preset?: TerminalPreset, title?: string) => Promise<TerminalInfo | null>
  killTerminal: (id: string) => Promise<void>
  setActiveTerminalId: (id: string | null) => void
  setShowActivityDock: (v: boolean) => void
  clearActivities: () => void
  fetchProjectStore: () => Promise<void>
  initProjectStore: () => Promise<boolean>
  syncProjectStore: () => Promise<void>
  simulateLiveFlow: () => Promise<void>

  fetchReports: () => Promise<void>
  selectReport: (id: string | null) => void
  createReport: (input: {
    title?: string
    severity?: ReportSeverity
    status?: ReportStatus
    endpointId?: string | null
    traceIds?: string[]
    tags?: string[]
    authorKind?: NoteAuthorKind
    authorName?: string
    content?: string
  }) => Promise<ReportDoc | null>
  updateReport: (
    id: string,
    patch: Partial<Pick<ReportDoc, 'title' | 'severity' | 'status' | 'endpointId' | 'traceIds' | 'tags' | 'content'>>
  ) => Promise<ReportDoc | null>
  deleteReport: (id: string) => Promise<void>
  uploadReportImage: (
    dataBase64: string,
    mimeType?: string,
    fileName?: string
  ) => Promise<{ filename: string; markdownUrl: string; previewUrl: string; sizeBytes: number } | null>
}

const DEFAULT_GOV: GovernanceConfig = {
  mode: 'read_only',
  autoApprove: false,
  paused: false,
  allowHosts: [],
  denyPathPatterns: [],
  rateLimitPerSec: 10,
  maxRequestsPerSession: 500,
  requestsUsed: 0,
  redactMode: true,
  allowedWriteMethodsInSession: [],
}

let wsInstance: WebSocket | null = null
let reconnectTimer: number | null = null
let toastSeq = 1

function upsertById<T extends { id: string }>(arr: T[], item: T): T[] {
  const idx = arr.findIndex((x) => x.id === item.id)
  if (idx < 0) return [...arr, item]
  const next = arr.slice()
  next[idx] = item
  return next
}

export const useLensStore = create<LensStore>((set, get) => ({
  connected: false,
  activeTab: 'canvas',
  services: [],
  endpoints: [],
  edges: [],
  agents: [],
  hypotheses: [],
  traces: [],
  observations: [],
  notes: [],
  noteLinks: [],
  reports: [],
  selectedReportId: null,
  reportsDir: null,
  profiles: [],
  approvals: [],
  governance: DEFAULT_GOV,

  selectedEndpointId: null,
  selectedTraceId: null,
  compareTraceA: null,
  compareTraceB: null,
  searchQuery: '',
  serviceFilter: 'all',
  categoryFilter: 'all',
  priorityFilter: 'all',
  hideNoise: false,
  agentFilter: 'all',
  activeBeams: {},

  theme: (typeof window !== 'undefined' && window.localStorage.getItem('apilens-theme') === 'light' ? 'light' : 'dark'),
  brainstormBoardMode:
    typeof window !== 'undefined' && window.localStorage.getItem('apilens-bs-mode') === 'columns'
      ? 'columns'
      : 'canvas',
  brainstormAuthorFilter: (() => {
    if (typeof window === 'undefined') return 'all' as const
    const saved = window.localStorage.getItem('apilens-bs-author')
    if (saved === 'human' || saved === 'ai' || saved === 'pinned' || saved === 'all') return saved
    return 'all' as const
  })(),
  harnessStatus: null,
  ocAgents: [],
  ocSessions: [],
  ocMessages: [],
  ocPermissions: [],
  ocLastMessagePing: 0,

  showApprovals: false,
  showImport: false,
  showSettings: false,
  showConnectAi: false,
  sidebarCollapsed: false,
  workspaceRoot: null,
  recentRoots: [],
  suggestedRoots: [],
  terminals: [],
  activeTerminalId: null,
  activities: [],
  projectStore: null,
  showActivityDock: true,
  toast: null,

  setTab: (tab) => set({ activeTab: tab === 'observations' ? 'brainstorm' : tab }),
  toggleTheme: () => {
    const next = get().theme === 'dark' ? 'light' : 'dark'
    try { window.localStorage.setItem('apilens-theme', next) } catch {}
    if (typeof document !== 'undefined') document.documentElement.dataset.theme = next
    set({ theme: next })
  },
  setBrainstormBoardMode: (mode) => {
    try { window.localStorage.setItem('apilens-bs-mode', mode) } catch {}
    set({ brainstormBoardMode: mode })
  },
  setBrainstormAuthorFilter: (filter) => {
    try { window.localStorage.setItem('apilens-bs-author', filter) } catch {}
    set({ brainstormAuthorFilter: filter })
  },
  toggleSidebar: () => set({ sidebarCollapsed: !get().sidebarCollapsed }),
  selectEndpoint: (id) => set({ selectedEndpointId: id }),
  selectTrace: (id) => set({ selectedTraceId: id }),
  setCompareTraces: (a, b) => set({ compareTraceA: a, compareTraceB: b }),
  setSearchQuery: (q) => set({ searchQuery: q }),
  setServiceFilter: (svc) => set({ serviceFilter: svc }),
  setCategoryFilter: (cat) => set({ categoryFilter: cat }),
  setPriorityFilter: (prio) => set({ priorityFilter: prio }),
  setHideNoise: (v) => set({ hideNoise: v }),
  setAgentFilter: (agent) => set({ agentFilter: agent }),
  setShowApprovals: (v) => set({ showApprovals: v }),
  setShowImport: (v) => set({ showImport: v }),
  setShowSettings: (v) => set({ showSettings: v }),
  setShowConnectAi: (v) => set({ showConnectAi: v }),
  pushToast: (text, tone = 'info') => {
    const id = toastSeq++
    set({ toast: { id, text, tone } })
    window.setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null })
    }, 3200)
  },

  refreshSnapshot: async () => {
    const res = await fetch('/api/snapshot')
    if (!res.ok) return
    const snap = (await res.json()) as FullSnapshot
    set({
      services: snap.services,
      endpoints: snap.endpoints,
      edges: snap.edges,
      agents: snap.agents,
      hypotheses: snap.hypotheses,
      traces: snap.traces,
      observations: snap.observations,
      notes: snap.notes ?? [],
      noteLinks: snap.noteLinks ?? [],
      profiles: snap.profiles,
      governance: snap.governance,
      approvals: snap.approvals,
    })
  },

  connectWs: () => {
    if (wsInstance && (wsInstance.readyState === WebSocket.OPEN || wsInstance.readyState === WebSocket.CONNECTING)) {
      return
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const url = `${proto}//${window.location.host}/ws`
    const ws = new WebSocket(url)
    wsInstance = ws

    ws.onopen = () => {
      set({ connected: true })
    }

    ws.onclose = () => {
      set({ connected: false })
      wsInstance = null
      if (reconnectTimer === null) {
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null
          get().connectWs()
        }, 1500)
      }
    }

    ws.onmessage = (ev) => {
      let msg: WsEvent
      try {
        msg = JSON.parse(ev.data) as WsEvent
      } catch {
        return
      }

      const st = get()
      if (msg.type === 'snapshot:init' || msg.type === 'session:reset') {
        set({
          services: msg.data.services,
          endpoints: msg.data.endpoints,
          edges: msg.data.edges,
          agents: msg.data.agents,
          hypotheses: msg.data.hypotheses,
          traces: msg.data.traces,
          observations: msg.data.observations,
          notes: msg.data.notes ?? [],
          noteLinks: msg.data.noteLinks ?? [],
          profiles: msg.data.profiles,
          governance: msg.data.governance,
          approvals: msg.data.approvals,
          ...(msg.type === 'session:reset' ? { activeBeams: {}, selectedTraceId: null } : {}),
        })
        return
      }

      if (msg.type === 'service:upserted') {
        set({ services: upsertById(st.services, msg.data) })
      } else if (msg.type === 'endpoint:upserted') {
        set({ endpoints: upsertById(st.endpoints, msg.data) })
      } else if (msg.type === 'endpoint:deleted') {
        set({
          endpoints: st.endpoints.filter((e) => e.id !== msg.data.id),
          edges: st.edges.filter((ed) => ed.sourceEndpointId !== msg.data.id && ed.targetEndpointId !== msg.data.id),
          ...(st.selectedEndpointId === msg.data.id ? { selectedEndpointId: null } : {}),
        })
      } else if (msg.type === 'edge:upserted') {
        set({ edges: upsertById(st.edges, msg.data) })
      } else if (msg.type === 'agent:updated') {
        set({ agents: upsertById(st.agents, msg.data) })
      } else if (msg.type === 'trace:started') {
        const agent = st.agents.find((a) => a.id === msg.data.agentId)
        const beam: ActiveBeam = {
          id: msg.data.id,
          agentId: msg.data.agentId,
          endpointId: msg.data.endpointId,
          color: agent?.color || '#0ea5e9',
          method: msg.data.method,
          label: msg.data.state === 'pending_approval' ? 'WAIT' : msg.data.method,
          state: msg.data.state === 'pending_approval' ? 'waiting' : 'in_flight',
        }
        set({
          traces: [msg.data, ...st.traces.filter((t) => t.id !== msg.data.id)].slice(0, 250),
          activeBeams: { ...st.activeBeams, [msg.data.id]: beam },
        })
      } else if (msg.type === 'trace:completed') {
        const agent = st.agents.find((a) => a.id === msg.data.agentId)
        const ok = msg.data.state === 'completed' && msg.data.statusCode < 400
        const beam: ActiveBeam = {
          id: msg.data.id,
          agentId: msg.data.agentId,
          endpointId: msg.data.endpointId,
          color: agent?.color || '#14b8a6',
          method: msg.data.method,
          label: msg.data.statusCode > 0 ? `${msg.data.statusCode} · ${msg.data.durationMs}ms` : msg.data.state,
          status: msg.data.statusCode,
          durationMs: msg.data.durationMs,
          state: ok ? 'completed' : 'error',
        }
        set({
          traces: [msg.data, ...st.traces.filter((t) => t.id !== msg.data.id)].slice(0, 250),
          activeBeams: { ...st.activeBeams, [msg.data.id]: beam },
        })
        const beamId = msg.data.id
        window.setTimeout(() => {
          const cur = { ...get().activeBeams }
          if (cur[beamId]) {
            delete cur[beamId]
            set({ activeBeams: cur })
          }
        }, 7000)
      } else if (msg.type === 'hypothesis:upserted') {
        set({ hypotheses: upsertById(st.hypotheses, msg.data) })
      } else if (msg.type === 'observation:created') {
        set({ observations: upsertById(st.observations, msg.data) })
        get().pushToast(`Observation mới: ${msg.data.title}`, 'warn')
      } else if (msg.type === 'note:upserted') {
        set({ notes: upsertById(st.notes, msg.data) })
      } else if (msg.type === 'note:deleted') {
        set({
          notes: st.notes.filter((n) => n.id !== msg.data.id),
          noteLinks: st.noteLinks.filter((l) => l.sourceNoteId !== msg.data.id && l.targetNoteId !== msg.data.id),
        })
      } else if (msg.type === 'note_link:upserted') {
        set({ noteLinks: upsertById(st.noteLinks, msg.data) })
      } else if (msg.type === 'note_link:deleted') {
        set({ noteLinks: st.noteLinks.filter((l) => l.id !== msg.data.id) })
      } else if (msg.type === 'approval:created') {
        set({ approvals: [...st.approvals.filter((a) => a.id !== msg.data.id), msg.data] })
        get().pushToast(`Cần duyệt: ${msg.data.method} ${msg.data.url}`, 'warn')
      } else if (msg.type === 'approval:resolved') {
        set({ approvals: st.approvals.filter((a) => a.id !== msg.data.id) })
      } else if (msg.type === 'governance:updated') {
        set({ governance: msg.data })
      } else if (msg.type === 'profiles:updated') {
        set({ profiles: msg.data })
      } else if (msg.type === 'import:completed') {
        get().pushToast(`+${msg.data.count} API (${msg.data.source}) đã lên bản đồ!`, 'success')
      } else if (msg.type === 'activity:event') {
        set({ activities: [msg.data, ...st.activities].slice(0, 80) })
      } else if (msg.type === 'project_store:status') {
        set({ projectStore: msg.data })
      } else if (msg.type === 'harness:status') {
        set({ harnessStatus: msg.data })
      } else if (msg.type === 'opencode:message') {
        set({ ocLastMessagePing: Date.now() })
        if (msg.data.sessionId === st.harnessStatus?.attachedSessionId) {
          void get().fetchOcMessages(msg.data.sessionId)
        }
      } else if (msg.type === 'opencode:permissions') {
        set({ ocPermissions: msg.data })
      } else if (msg.type === 'report:upserted') {
        set({ reports: upsertById(st.reports, msg.data) })
      } else if (msg.type === 'report:deleted') {
        set({
          reports: st.reports.filter((r) => r.id !== msg.data.id),
          ...(st.selectedReportId === msg.data.id ? { selectedReportId: null } : {}),
        })
      }
    }
  },

  updateGovernance: async (patch) => {
    const res = await fetch('/api/governance', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (res.ok) {
      const cfg = (await res.json()) as GovernanceConfig
      set({ governance: cfg })
      if (patch.redactMode !== undefined) {
        await get().refreshSnapshot()
      }
    }
  },

  decideApproval: async (id, decision, allowMethodInSession) => {
    await fetch(`/api/approvals/${encodeURIComponent(id)}/decide`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision, allowMethodInSession }),
    })
  },

  updateEndpoint: async (id, patch) => {
    const res = await fetch(`/api/endpoints/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (res.ok) {
      const ep = (await res.json()) as EndpointNode
      set({ endpoints: upsertById(get().endpoints, ep) })
    }
  },

  autoClassifyEndpoints: async () => {
    const res = await fetch('/api/endpoints/auto-classify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    if (!res.ok) {
      get().pushToast('Không phân loại tự động được API', 'warn')
      return
    }
    const data = (await res.json()) as { count: number; endpoints: EndpointNode[] }
    set({ endpoints: data.endpoints })
    get().pushToast(`Đã phân loại tự động ${data.count} API!`, 'success')
  },

  classifyEndpoints: async (updates) => {
    const res = await fetch('/api/endpoints/classify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ updates }),
    })
    if (!res.ok) return
    const data = (await res.json()) as { endpoints: EndpointNode[] }
    let next = get().endpoints
    for (const ep of data.endpoints) next = upsertById(next, ep)
    set({ endpoints: next })
  },

  sendManualRequest: async (input) => {
    const res = await fetch('/api/requests/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...input, agentId: 'manual-repeater' }),
    })
    const trace = (await res.json()) as TraceRecord
    return trace
  },

  extractRoutesFromTrace: async (traceId) => {
    const res = await fetch(`/api/traces/${encodeURIComponent(traceId)}/extract-routes`, {
      method: 'POST',
    })
    if (!res.ok) return { added: 0 }
    const data = (await res.json()) as { added: number }
    get().pushToast(`Đã thêm ${data.added} route tìm thấy trong JS!`, 'success')
    return data
  },

  resetSession: async (clearAssets = false) => {
    await fetch('/api/session/reset', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clearAssets }),
    })
    await get().refreshSnapshot()
  },

  createNote: async (input) => {
    const res = await fetch('/api/notes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        authorKind: 'human',
        authorName: 'You',
        color: 'yellow',
        tags: [],
        ...input,
      }),
    })
    if (!res.ok) {
      const txt = await res.text().catch(() => '')
      get().pushToast(`Không ghim được note (${res.status}): ${txt.slice(0, 80)}`, 'warn')
      return null
    }
    const note = (await res.json()) as ApiNote
    set({ notes: upsertById(get().notes, note) })
    return note
  },

  updateNote: async (id, patch) => {
    const res = await fetch(`/api/notes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (!res.ok) {
      get().pushToast(`Không cập nhật được note (HTTP ${res.status})`, 'warn')
      return null
    }
    const note = (await res.json()) as ApiNote
    set({ notes: upsertById(get().notes, note) })
    return note
  },

  deleteNote: async (id) => {
    await fetch(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' })
    set({
      notes: get().notes.filter((n) => n.id !== id),
      noteLinks: get().noteLinks.filter((l) => l.sourceNoteId !== id && l.targetNoteId !== id),
    })
  },

  askAiOnNote: async (noteId, question, target = 'btw') => {
    const res = await fetch(`/api/notes/${encodeURIComponent(noteId)}/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        question,
        target,
        sessionId: get().harnessStatus?.attachedSessionId || undefined,
      }),
    })
    const data = await res.json()
    if (!res.ok) {
      get().pushToast(data.error || 'Không gửi được câu hỏi cho AI', 'warn')
      return null
    }
    const note = data as ApiNote
    set({ notes: upsertById(get().notes, note) })
    get().pushToast(`Đã gửi phản biện tới ${target === 'btw' ? 'OpenCode /btw' : target.toUpperCase()}!`, 'info')
    return note
  },

  sendNoteToAi: async (noteId) => {
    const note = get().notes.find((n) => n.id === noteId)
    if (!note) return
    const promptLines = [
      `[Note từ người dùng · id=${note.id}]`,
      `Tiêu đề: ${note.title || '(không tiêu đề)'}`,
      ...(note.endpointId ? [`API liên quan: ${note.endpointId}`] : []),
      ...(note.tags.length > 0 ? [`Tags: ${note.tags.join(', ')}`] : []),
      '',
      note.content || '(trống)',
      '',
      'Hãy xem xét note này, kiểm tra/phản hồi ngắn gọn bằng reply_to_note (hoặc take_note nếu có phát hiện mới), và nếu thấy vấn đề bảo mật hãy cập nhật vulnStatus/vulnType bằng classify_endpoints.',
    ]
    const fullText = promptLines.join('\n')
    const attachedId = get().harnessStatus?.attachedSessionId
    if (get().harnessStatus?.opencodeConnected && attachedId) {
      const ok = await get().sendOcPrompt(attachedId, fullText)
      if (ok) {
        get().pushToast('Đã gửi Note vào OpenCode session hiện tại!', 'success')
        return
      }
    }
    await get().askAiOnNote(noteId, note.content || note.title || 'Xem xét note này', 'btw')
  },

  fetchHarnessStatus: async () => {
    const res = await fetch('/api/harness/status')
    if (!res.ok) return
    const status = (await res.json()) as HarnessStatus
    set({ harnessStatus: status })
    if (status.opencodeConnected) {
      void get().fetchOcAgents()
      void get().fetchOcSessions()
      const pRes = await fetch('/api/harness/permissions')
      if (pRes.ok) {
        const pd = (await pRes.json()) as { permissions: OpenCodePermissionRequest[] }
        set({ ocPermissions: pd.permissions ?? [] })
      }
    }
  },

  reconnectHarness: async () => {
    const res = await fetch('/api/harness/reconnect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    if (!res.ok) return
    const status = (await res.json()) as HarnessStatus
    set({ harnessStatus: status })
    if (status.opencodeConnected) {
      void get().fetchOcAgents()
      await get().fetchOcSessions()
      get().pushToast(`Đã kết nối OpenCode (${status.opencodeUrl})!`, 'success')
    } else {
      get().pushToast('Không tìm thấy OpenCode local server', 'warn')
    }
  },

  fetchOcAgents: async () => {
    const res = await fetch('/api/harness/agents')
    if (!res.ok) return
    const data = (await res.json()) as { agents: OpenCodeAgentInfo[] }
    set({ ocAgents: data.agents ?? [] })
  },

  setOcSessionAgent: async (sessionId, agent) => {
    const res = await fetch(`/api/harness/sessions/${encodeURIComponent(sessionId)}/agent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ agent }),
    })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      get().pushToast(data.error || 'Chuyển agent lỗi', 'warn')
      return false
    }
    set((st) => ({
      ocSessions: st.ocSessions.map((s) => (s.id === sessionId ? { ...s, agent } : s)),
    }))
    get().pushToast(`Đã chuyển session sang agent "${agent}"`, 'success')
    return true
  },

  fetchOcSessions: async () => {
    const res = await fetch('/api/harness/sessions')
    if (!res.ok) return
    const data = (await res.json()) as { sessions: OpenCodeSessionInfo[] }
    const list = data.sessions ?? []
    set({ ocSessions: list })
    if (!get().harnessStatus?.attachedSessionId && list.length > 0) {
      await get().attachOcSession(list[0].id)
    }
  },

  createOcSession: async (title) => {
    const res = await fetch('/api/harness/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title }),
    })
    const data = await res.json()
    if (!res.ok) {
      get().pushToast(data.error || 'Không tạo được session mới', 'warn')
      return null
    }
    const created = data as OpenCodeSessionInfo
    await get().fetchOcSessions()
    await get().fetchOcMessages(created.id)
    get().pushToast(`Đã tạo session & gắn Harness: ${created.title}`, 'success')
    return created
  },

  attachOcSession: async (sessionId) => {
    const res = await fetch(`/api/harness/sessions/${encodeURIComponent(sessionId)}/attach`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    if (!res.ok) return
    const data = await res.json()
    if (data.status) set({ harnessStatus: data.status as HarnessStatus })
    await get().fetchOcMessages(sessionId)
    get().pushToast(
      `Đã gắn Harness (Proxy:${data.envInjected ? 'ON' : 'off'} · Rules:${data.rulesInjected ? 'ON' : 'off'})`,
      'success'
    )
  },

  fetchOcMessages: async (sessionId) => {
    const res = await fetch(`/api/harness/sessions/${encodeURIComponent(sessionId)}/messages?limit=50`)
    if (!res.ok) return
    const data = (await res.json()) as { messages: OpenCodeMessageItem[] }
    set({ ocMessages: data.messages ?? [] })
  },

  sendOcPrompt: async (sessionId, text, files) => {
    const res = await fetch(`/api/harness/sessions/${encodeURIComponent(sessionId)}/prompt`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, ...(files && files.length > 0 ? { files } : {}) }),
    })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      get().pushToast(data.error || 'Gửi prompt lỗi', 'warn')
      return false
    }
    await get().fetchOcMessages(sessionId)
    return true
  },

  interruptOcSession: async (sessionId) => {
    await fetch(`/api/harness/sessions/${encodeURIComponent(sessionId)}/interrupt`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    get().pushToast('Đã gửi lệnh dừng session', 'info')
  },

  replyOcPermission: async (sessionId, requestId, decision) => {
    const res = await fetch(
      `/api/harness/permissions/${encodeURIComponent(sessionId)}/${encodeURIComponent(requestId)}/reply`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision }),
      }
    )
    if (res.ok) {
      set({ ocPermissions: get().ocPermissions.filter((p) => p.id !== requestId) })
      get().pushToast(`Đã trả lời quyền: ${decision}`, 'success')
    }
  },

  createNoteLink: async (input) => {
    const res = await fetch('/api/note-links', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        label: 'relates to',
        color: '#1e293b',
        authorKind: 'human',
        authorName: 'You',
        ...input,
      }),
    })
    if (!res.ok) return null
    const link = (await res.json()) as NoteLink
    set({ noteLinks: upsertById(get().noteLinks, link) })
    return link
  },

  updateNoteLink: async (id, patch) => {
    const res = await fetch(`/api/note-links/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (!res.ok) return null
    const link = (await res.json()) as NoteLink
    set({ noteLinks: upsertById(get().noteLinks, link) })
    return link
  },

  deleteNoteLink: async (id) => {
    await fetch(`/api/note-links/${encodeURIComponent(id)}`, { method: 'DELETE' })
    set({ noteLinks: get().noteLinks.filter((l) => l.id !== id) })
  },

  loadDemoWorkspace: async () => {
    const res = await fetch('/api/demo/seed', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    if (!res.ok) {
      get().pushToast('Không tải được demo workspace', 'warn')
      return
    }
    await get().refreshSnapshot()
    get().pushToast('Đã nạp Demo APIs + Notes + Dots!', 'success')
  },

  fetchWorkspace: async () => {
    const res = await fetch('/api/workspace')
    if (!res.ok) {
      if (res.status === 404) {
        get().pushToast('Server API-Lens đang chạy bản cũ — hãy khởi động lại API-Lens!', 'warn')
      }
      return
    }
    const data = (await res.json()) as {
      currentRoot: string | null
      recentRoots: string[]
      suggestedRoots: string[]
    }
    set({
      workspaceRoot: data.currentRoot,
      recentRoots: data.recentRoots ?? [],
      suggestedRoots: data.suggestedRoots ?? [],
    })
  },

  openWorkspace: async (dirPath) => {
    const res = await fetch('/api/workspace/open', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: dirPath }),
    })
    const data = await res.json()
    if (!res.ok) {
      get().pushToast(data.error || 'Không mở được thư mục', 'warn')
      return false
    }
    set({
      workspaceRoot: data.currentRoot,
      recentRoots: data.recentRoots ?? [],
      suggestedRoots: data.suggestedRoots ?? [],
    })
    get().pushToast(`Đã mở project: ${data.currentRoot}`, 'success')
    void get().fetchReports()
    return true
  },

  pickWorkspaceFolder: async () => {
    try {
      const res = await fetch('/api/workspace/pick-folder', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      const text = await res.text()
      let data: any = {}
      try { data = JSON.parse(text) } catch {}
      if (!res.ok) {
        const msg = res.status === 404
          ? 'Server API-Lens đang chạy bản cũ — hãy khởi động lại API-Lens!'
          : (data.error || `Không mở được hộp thoại chọn thư mục (HTTP ${res.status})`)
        get().pushToast(msg, 'warn')
        return null
      }
      if (data.cancelled) return null
      set({
        workspaceRoot: data.currentRoot,
        recentRoots: data.recentRoots ?? [],
        suggestedRoots: data.suggestedRoots ?? [],
      })
      get().pushToast(`Đã mở project: ${data.currentRoot}`, 'success')
      void get().fetchReports()
      return data.currentRoot as string
    } catch (err) {
      get().pushToast(`Lỗi gọi Browse: ${err instanceof Error ? err.message : String(err)}`, 'warn')
      return null
    }
  },

  fetchTerminals: async () => {
    const res = await fetch('/api/terminals')
    if (!res.ok) {
      if (res.status === 404) {
        get().pushToast('Server API-Lens đang chạy bản cũ — hãy khởi động lại API-Lens!', 'warn')
      }
      return
    }
    const data = (await res.json()) as { terminals: TerminalInfo[] }
    const list = data.terminals ?? []
    const cur = get().activeTerminalId
    set({
      terminals: list,
      activeTerminalId: cur && list.some((t) => t.id === cur) ? cur : list[0]?.id ?? null,
    })
  },

  spawnTerminal: async (preset = 'powershell', title) => {
    const res = await fetch('/api/terminals', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        preset,
        title,
        cwd: get().workspaceRoot || undefined,
      }),
    })
    const data = await res.json()
    if (!res.ok) {
      get().pushToast(data.error || 'Không mở được terminal', 'warn')
      return null
    }
    const term = data as TerminalInfo
    set({
      terminals: [...get().terminals, term],
      activeTerminalId: term.id,
    })
    return term
  },

  killTerminal: async (id) => {
    await fetch(`/api/terminals/${encodeURIComponent(id)}`, { method: 'DELETE' })
    const remaining = get().terminals.filter((t) => t.id !== id)
    set({
      terminals: remaining,
      activeTerminalId: get().activeTerminalId === id ? remaining[0]?.id ?? null : get().activeTerminalId,
    })
  },

  setActiveTerminalId: (id) => set({ activeTerminalId: id }),

  setShowActivityDock: (v) => set({ showActivityDock: v }),

  clearActivities: () => set({ activities: [] }),

  fetchProjectStore: async () => {
    const res = await fetch('/api/workspace/store-status')
    if (!res.ok) return
    const status = (await res.json()) as ProjectStoreStatus
    set({ projectStore: status })
  },

  initProjectStore: async () => {
    const res = await fetch('/api/workspace/init-store', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    const data = await res.json()
    if (!res.ok) {
      get().pushToast(data.error || 'Không khởi tạo được .apilens/', 'warn')
      return false
    }
    set({ projectStore: data as ProjectStoreStatus })
    get().pushToast('Đã tạo thư mục chuẩn .apilens/ & bật đồng bộ 2 chiều!', 'success')
    return true
  },

  syncProjectStore: async () => {
    const res = await fetch('/api/workspace/sync-now', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    if (!res.ok) {
      get().pushToast('Không đồng bộ được .apilens/', 'warn')
      return
    }
    const data = (await res.json()) as ProjectStoreStatus & { importedChanges?: number }
    set({ projectStore: data })
    get().pushToast(`Đã đồng bộ .apilens/ (+${data.importedChanges ?? 0} thay đổi từ đĩa)`, 'success')
  },

  simulateLiveFlow: async () => {
    const res = await fetch('/api/demo/simulate-flow', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    if (!res.ok) {
      get().pushToast('Không chạy được Test Live Flow', 'warn')
      return
    }
    const curTab = get().activeTab
    set({
      showActivityDock: true,
      ...(curTab !== 'canvas' && curTab !== 'flow' ? { activeTab: 'canvas' as LensTab } : {}),
    })
    get().pushToast('Đang chạy luồng AI live (AGY → OpenCode → AGY → Note)...', 'info')
  },

  fetchReports: async () => {
    const res = await fetch('/api/reports')
    if (!res.ok) return
    const data = (await res.json()) as { reports: ReportDoc[]; dir: string }
    const list = data.reports ?? []
    const cur = get().selectedReportId
    set({
      reports: list,
      reportsDir: data.dir ?? null,
      selectedReportId: cur && list.some((r) => r.id === cur) ? cur : list[0]?.id ?? null,
    })
  },

  selectReport: (id) => set({ selectedReportId: id }),

  createReport: async (input) => {
    const res = await fetch('/api/reports', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
    if (!res.ok) {
      get().pushToast('Không tạo được báo cáo', 'warn')
      return null
    }
    const doc = (await res.json()) as ReportDoc
    set({ reports: upsertById(get().reports, doc), selectedReportId: doc.id })
    return doc
  },

  updateReport: async (id, patch) => {
    const res = await fetch(`/api/reports/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (!res.ok) {
      get().pushToast('Không cập nhật được báo cáo', 'warn')
      return null
    }
    const doc = (await res.json()) as ReportDoc
    set({ reports: upsertById(get().reports, doc) })
    return doc
  },

  deleteReport: async (id) => {
    const res = await fetch(`/api/reports/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (!res.ok) {
      get().pushToast('Không xóa được báo cáo', 'warn')
      return
    }
    const remaining = get().reports.filter((r) => r.id !== id)
    set({
      reports: remaining,
      selectedReportId: get().selectedReportId === id ? remaining[0]?.id ?? null : get().selectedReportId,
    })
    get().pushToast('Đã xóa báo cáo', 'info')
  },

  uploadReportImage: async (dataBase64, mimeType, fileName) => {
    const res = await fetch('/api/reports/assets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dataBase64, mimeType, fileName }),
    })
    const data = await res.json()
    if (!res.ok) {
      get().pushToast(data.error || 'Tải ảnh lỗi', 'warn')
      return null
    }
    return data as { filename: string; markdownUrl: string; previewUrl: string; sizeBytes: number }
  },
}))
